import io
import os
import tempfile
import unittest
import zipfile
from unittest.mock import patch

from aiohttp import ClientSession, CookieJar
from aiohttp.test_utils import TestClient, TestServer
from docx import Document

from python_server.app import create_app
from python_server.formats import export_file
from python_server.models import make_doc, serialize


class UxAndWordEnhancementsTest(unittest.IsolatedAsyncioTestCase):
    def test_word_new_nodes_roundtrip_and_docx_export(self):
        doc_json = {
            "type": "doc",
            "content": [
                {
                    "type": "heading",
                    "attrs": {"level": 1},
                    "content": [{"type": "text", "text": "扩展节点验证"}],
                },
                {
                    "type": "paragraph",
                    "attrs": {"indent": 2, "lineSpacing": 1.5},
                    "content": [
                        {
                            "type": "text",
                            "text": "高亮与字体",
                            "marks": [
                                {
                                    "type": "textStyle",
                                    "attrs": {
                                        "fontFamily": "Microsoft YaHei",
                                        "backgroundColor": "#fef08a",
                                        "color": "#245aa4",
                                    },
                                }
                            ],
                        },
                        {"type": "text", "text": "2", "marks": [{"type": "superscript"}]},
                        {"type": "text", "text": "0", "marks": [{"type": "subscript"}]},
                        {"type": "mathInline", "attrs": {"latex": "x^2+y^2=z^2"}},
                        {"type": "footnote", "attrs": {"id": "fn1", "text": "参考注释"}},
                    ],
                },
                {
                    "type": "taskList",
                    "content": [
                        {
                            "type": "taskItem",
                            "attrs": {"checked": True},
                            "content": [{"type": "paragraph", "content": [{"type": "text", "text": "已完成项"}]}],
                        },
                        {
                            "type": "taskItem",
                            "attrs": {"checked": False},
                            "content": [{"type": "paragraph", "content": [{"type": "text", "text": "待办项"}]}],
                        },
                    ],
                },
                {
                    "type": "callout",
                    "attrs": {"tone": "tip"},
                    "content": [{"type": "paragraph", "content": [{"type": "text", "text": "提示框内容"}]}],
                },
                {
                    "type": "codeBlock",
                    "attrs": {"language": "python"},
                    "content": [{"type": "text", "text": "print('hello')"}],
                },
                {"type": "mathBlock", "attrs": {"latex": "\\sum_{i=1}^n i"}},
                {"type": "pageBreak"},
                {
                    "type": "table",
                    "content": [
                        {
                            "type": "tableRow",
                            "content": [
                                {
                                    "type": "tableCell",
                                    "attrs": {"colspan": 1, "rowspan": 1, "backgroundColor": "#dbeafe"},
                                    "content": [{"type": "paragraph", "content": [{"type": "text", "text": "单元格背景"}]}],
                                }
                            ],
                        }
                    ],
                },
            ],
        }
        ydoc = make_doc("word", doc_json)
        restored = serialize("word", ydoc)
        types = [node["type"] for node in restored["content"]]
        self.assertEqual(
            types,
            ["heading", "paragraph", "taskList", "callout", "codeBlock", "mathBlock", "pageBreak", "table"],
        )

        docx_bytes = export_file("word", restored)
        with zipfile.ZipFile(io.BytesIO(docx_bytes)) as zf:
            self.assertIn("word/document.xml", zf.namelist())
        loaded = Document(io.BytesIO(docx_bytes))
        full_text = "\n".join(p.text for p in loaded.paragraphs)
        self.assertIn("扩展节点验证", full_text)
        self.assertIn("☑ 已完成项", full_text)
        self.assertIn("☐ 待办项", full_text)
        self.assertIn("提示框内容", full_text)
        self.assertIn("print('hello')", full_text)
        self.assertIn("x^2+y^2=z^2", full_text)
        self.assertIn("[参考注释]", full_text)

    async def test_comment_edit_and_delete_permissions(self):
        with tempfile.TemporaryDirectory() as data, patch.dict(
            os.environ,
            {
                "DATA_DIR": data,
                "REGISTRATION_MODE": "legacy",
                "DEMO_ENABLED": "true",
                "COOKIE_SECURE": "false",
                "REGISTRATION_EMAIL_VERIFY": "false",
            },
        ):
            app = create_app()
            async with TestServer(app) as server:
                base = str(server.make_url(""))
                async with (
                    ClientSession(base, cookie_jar=CookieJar(unsafe=True)) as owner_client,
                    ClientSession(base, cookie_jar=CookieJar(unsafe=True)) as guest_client,
                ):
                    self.assertEqual((await owner_client.post("/api/auth/demo", json={})).status, 200)
                    me = await (await owner_client.get("/api/me")).json()
                    team_id = me["teams"][0]["id"]
                    files = await (await owner_client.get(f"/api/teams/{team_id}/files")).json()
                    word = next(f for f in files if f["type"] == "word")

                    # Share view link with guest
                    link_res = await owner_client.post("/api/links", json={"fileId": word["id"], "role": "view"})
                    self.assertEqual(link_res.status, 200)
                    link_id = (await link_res.json())["id"]

                    self.assertEqual((await guest_client.post("/api/auth/demo", json={})).status, 200)
                    self.assertEqual((await guest_client.post(f"/api/links/{link_id}/join", json={})).status, 200)

                    # Owner posts a comment
                    created = await owner_client.post(f"/api/files/{word['id']}/comments", json={"body": "原始评论"})
                    self.assertEqual(created.status, 200)
                    cid = (await created.json())["id"]

                    # Guest cannot edit or delete owner's comment
                    self.assertEqual(
                        (await guest_client.patch(f"/api/files/{word['id']}/comments/{cid}", json={"body": "篡改"})).status,
                        403,
                    )
                    self.assertEqual(
                        (await guest_client.delete(f"/api/files/{word['id']}/comments/{cid}")).status,
                        403,
                    )

                    # Owner can edit own comment
                    self.assertEqual(
                        (await owner_client.patch(f"/api/files/{word['id']}/comments/{cid}", json={"body": "更新后的评论"})).status,
                        200,
                    )
                    listed = await (await owner_client.get(f"/api/files/{word['id']}/comments")).json()
                    self.assertEqual(listed[0]["body"], "更新后的评论")

                    # Guest can post, edit, and delete their own comment even with view access
                    guest_c = await guest_client.post(f"/api/files/{word['id']}/comments", json={"body": "访客意见"})
                    self.assertEqual(guest_c.status, 200)
                    gcid = (await guest_c.json())["id"]
                    self.assertEqual(
                        (await guest_client.patch(f"/api/files/{word['id']}/comments/{gcid}", json={"body": "访客补充"})).status,
                        200,
                    )
                    # Guest still cannot toggle resolved without edit permission
                    self.assertEqual(
                        (await guest_client.patch(f"/api/files/{word['id']}/comments/{gcid}", json={"resolved": True})).status,
                        403,
                    )
                    self.assertEqual(
                        (await guest_client.delete(f"/api/files/{word['id']}/comments/{gcid}")).status,
                        200,
                    )

                    # Owner deletes own comment
                    self.assertEqual(
                        (await owner_client.delete(f"/api/files/{word['id']}/comments/{cid}")).status,
                        200,
                    )
                    remaining = await (await owner_client.get(f"/api/files/{word['id']}/comments")).json()
                    self.assertEqual(remaining, [])

    async def test_quota_full_response_includes_machine_code(self):
        with tempfile.TemporaryDirectory() as data, patch.dict(
            os.environ,
            {
                "DATA_DIR": data,
                "REGISTRATION_MODE": "legacy",
                "DEMO_ENABLED": "true",
                "COOKIE_SECURE": "false",
                "REGISTRATION_EMAIL_VERIFY": "false",
                "ACCOUNT_STORAGE_LIMIT_BYTES": "1",
            },
        ):
            app = create_app()
            async with TestClient(TestServer(app)) as client:
                self.assertEqual((await client.post("/api/auth/demo", json={})).status, 200)
                me = await (await client.get("/api/me")).json()
                team_id = me["teams"][0]["id"]
                user_id = me["user"]["id"]
                from python_server.db import Database
                db = Database(data)
                db.execute("UPDATE account_storage SET cap=1 WHERE owner=?", (user_id,))
                db.close()
                res = await client.post(
                    "/api/files",
                    json={"teamId": team_id, "type": "word", "name": "超配额文档"},
                )
                self.assertEqual(res.status, 507)
                payload = await res.json()
                self.assertEqual(payload.get("code"), "cloud_storage_full")

                # Upload endpoint should also return cloud_storage_full on 507
                from aiohttp import FormData
                form = FormData()
                form.add_field("teamId", team_id)
                form.add_field(
                    "file",
                    b"hello world quota test",
                    filename="quota.txt",
                    content_type="text/plain",
                )
                up_res = await client.post("/api/upload", data=form)
                self.assertEqual(up_res.status, 507)
                up_payload = await up_res.json()
                self.assertEqual(up_payload.get("code"), "cloud_storage_full")


if __name__ == "__main__":
    unittest.main()
