import base64
import io
import os
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from aiohttp.test_utils import TestClient, TestServer
from PIL import Image
from python_server.app import create_app
from python_server.formats import export_file, import_file


class StorageAndProfileTest(unittest.IsolatedAsyncioTestCase):
    async def test_quota_and_avatar(self):
        with tempfile.TemporaryDirectory() as folder, patch.dict(os.environ, {'REGISTRATION_MODE':'legacy', 'DATA_DIR':folder}):
            async with TestClient(TestServer(create_app())) as client:
                image=io.BytesIO()
                Image.new('RGB',(128,128),'green').save(image,format='JPEG')
                picture='data:image/jpeg;base64,'+base64.b64encode(image.getvalue()).decode()
                account={'email':'avatar@example.invalid','password':'temporary-fixture','name':'测试','avatar':picture}
                response=await client.post('/api/auth/register',json=account)
                self.assertEqual(response.status,200)
                profile=await (await client.get('/api/me')).json()
                self.assertTrue(profile['user']['avatar'].startswith('data:image/jpeg;base64,'))
                team=profile['teams'][0]['id']
                members=await (await client.get('/api/teams/'+team+'/members')).json()
                self.assertEqual(members[0]['avatar'],profile['user']['avatar'])
                with sqlite3.connect(Path(folder)/'togedoc.sqlite') as con:
                    account_id=profile['user']['id']
                    used,=con.execute('SELECT used FROM account_storage WHERE owner=?',(account_id,)).fetchone()
                    self.assertGreater(used,0)
                    con.execute('UPDATE account_storage SET cap=used WHERE owner=?',(account_id,))
                    con.commit()
                    response=await client.post('/api/files',json=dict(teamId=team,type='word',name='限额测试'))
                    self.assertEqual(response.status,507)
                    self.assertEqual(con.execute('SELECT used FROM account_storage WHERE owner=?',(account_id,)).fetchone()[0],used)
                    con.execute('UPDATE account_storage SET cap=0 WHERE owner=?',(account_id,))
                    con.execute("INSERT INTO replicas(owner,id,team,kind,state,name,updated,revision) VALUES(?,'id','t','word',x'000102','n','d',1)",(account_id,))
                    con.execute("UPDATE replicas SET state=x'01'")
                    self.assertEqual(con.execute('SELECT used FROM account_storage WHERE owner=?',(account_id,)).fetchone()[0],used+1)
                    con.execute("DELETE FROM replicas")
                    self.assertEqual(con.execute('SELECT used FROM account_storage WHERE owner=?',(account_id,)).fetchone()[0],used)

    def test_merged_cells(self):
        def cell(text,w=1,h=1):
            return {'type':'tableCell','attrs':{'colspan':w,'rowspan':h},'content':[{'type':'paragraph','content':[{'type':'text','text':text}]}]}
        model={'type':'doc','content':[{'type':'table','content':[
            {'type':'tableRow','content':[cell('跨行列',2,2),cell('第一行')]},
            {'type':'tableRow','content':[cell('第二行')]},
        ]}]}
        doc=import_file(export_file('word',model),'merged.docx')[1]
        rows=doc['content'][0]['content']
        self.assertEqual(rows[0]['content'][0]['attrs'],{'colspan':2,'rowspan':2})
        self.assertEqual(len(rows[1]['content']),1)
        self.assertEqual(rows[1]['content'][0]['content'][0]['content'][0]['text'],'第二行')
