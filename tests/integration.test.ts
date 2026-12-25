import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import * as Y from "yjs";
import { WebsocketProvider } from "y-websocket";
import WebSocket from "ws";

const port = 3197,
  base = `http://localhost:${port}`;
let dir: string, server: ChildProcess;
let serverLogs = "";
const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));
before(async () => {
  dir = await mkdtemp(join(tmpdir(), "togedoc-test-"));
  server = spawn(process.env.PYTHON_EXECUTABLE || "python3", ["-m", "python_server.app"], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      PORT: String(port),
      APP_ORIGIN: base,
      DATA_DIR: dir,
      REGISTRATION_MODE: "legacy",
      INITIAL_REGISTRATION: "open",
      DEMO_ENABLED: "false",
      SESSION_SECRET: "test-only-secret-not-for-deployment",
      NODE_ENV: "test",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  server.stdout?.on("data", (b) => (serverLogs += b));
  server.stderr?.on("data", (b) => (serverLogs += b));
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(base + "/api/health")).ok) return;
    } catch {}
    await delay(100);
  }
  throw new Error("Server did not start: " + serverLogs);
});
after(async () => {
  server?.kill("SIGTERM");
  if (server && server.exitCode === null)
    await Promise.race([once(server, "exit"), delay(3000)]);
  if (dir) await rm(dir, { recursive: true, force: true });
});
function client() {
  let cookie = "";
  return {
    get cookie() {
      return cookie;
    },
    async request(path: string, method = "GET", data?: any) {
      const response = await fetch(base + "/api" + path, {
        method,
        headers: {
          Cookie: cookie,
          "Content-Type": "application/json",
          Origin: base,
        },
        ...(data ? { body: JSON.stringify(data) } : {}),
      });
      const set = response.headers.get("set-cookie");
      if (set) cookie = set.split(";")[0];
      let json: any;
      try {
        json = await response.json();
      } catch {
        json = null;
      }
      return { status: response.status, body: json };
    },
  };
}
async function provider(id: string, cookie: string) {
  const doc = new Y.Doc();
  class AuthedSocket extends WebSocket {
    constructor(url: string) {
      super(url, { headers: { Cookie: cookie, Origin: base } });
    }
  }
  const p = new WebsocketProvider(`ws://localhost:${port}/collab`, id, doc, {
    WebSocketPolyfill: AuthedSocket as any,
    disableBc: true,
  });
  p.messageHandlers[4] = () => {};
  await Promise.race([
    new Promise<void>((resolve) =>
      p.on("sync", (v) => {
        if (v) resolve();
      }),
    ),
    delay(7000).then(() => {
      throw Error("WebSocket sync timed out");
    }),
  ]);
  return { doc, p };
}
test("accounts, team isolation, sharing, collaboration, persistence, versions and revocation", async (t) => {
  const owner = client(),
    editor = client(),
    viewer = client(),
    outsider = client();
  for (const [i, c] of [owner, editor, viewer, outsider].entries()) {
    const result = await c.request("/auth/register", "POST", {
      email: `test${i}@example.com`,
      password: "test-password-123",
      name: ["所有者", "协作者", "访客", "外部用户"][i],
    });
    assert.equal(result.status, 200, JSON.stringify(result));
  }
  const me = (await owner.request("/me")).body;
  const team = me.teams[0].id;
  const file = (
    await owner.request("/files", "POST", {
      teamId: team,
      name: "协作验证表格",
      type: "sheet",
    })
  ).body;
  await t.test("unauthorized reads and mutations are denied", async () => {
    assert.equal((await outsider.request("/files/" + file.id)).status, 403);
    assert.equal(
      (await outsider.request("/teams/" + team + "/files")).status,
      403,
    );
    assert.equal(
      (await outsider.request("/files/" + file.id, "PATCH", { name: "oops" }))
        .status,
      403,
    );
    assert.equal((await client().request("/files/" + file.id)).status, 401);
  });
  const editLink = (
    await owner.request("/links", "POST", { fileId: file.id, role: "edit" })
  ).body;
  assert.equal(
    (await editor.request("/links/" + editLink.id + "/join", "POST")).status,
    200,
  );
  const viewLink = (
    await owner.request("/links", "POST", { fileId: file.id, role: "view" })
  ).body;
  assert.equal(
    (await viewer.request("/links/" + viewLink.id + "/join", "POST")).status,
    200,
  );
  await t.test(
    "file shares do not expose the full team and read-only writes fail",
    async () => {
      assert.equal(
        (await editor.request("/teams/" + team + "/files")).status,
        403,
      );
      assert.equal(
        (await viewer.request("/files/" + file.id)).body.permission,
        "view",
      );
      assert.equal(
        (await viewer.request("/files/" + file.id, "PATCH", { name: "bad" }))
          .status,
        403,
      );
    },
  );
  const a = await provider(file.id, owner.cookie),
    b = await provider(file.id, editor.cookie),
    v = await provider(file.id, viewer.cookie);
  try {
    await t.test(
      "separate clients merge concurrent edits and readonly websocket cannot write",
      async () => {
        a.doc.getMap("cells").set("A1", "101");
        b.doc.getMap("cells").set("B1", "202");
        for (let i = 0; i < 30; i++) {
          if (
            a.doc.getMap("cells").get("B1") === "202" &&
            b.doc.getMap("cells").get("A1") === "101"
          )
            break;
          await delay(100);
        }
        assert.equal(a.doc.getMap("cells").get("B1"), "202");
        assert.equal(b.doc.getMap("cells").get("A1"), "101");
        v.doc.getMap("cells").set("Z9", "hacked");
        await delay(300);
        const fresh = (await owner.request("/files/" + file.id)).body;
        assert.equal(!!fresh.auto_save, false);
        assert.notEqual(fresh.preview.cells.A1, "101");
        a.p.ws!.send(new Uint8Array([4, 2]));
        let stored = fresh;
        for (let i = 0; i < 40 && !stored.auto_save; i++) {
          await delay(25);
          stored = (await owner.request("/files/" + file.id)).body;
        }
        assert.equal(stored.preview.cells.A1, "101");
        assert.equal(stored.preview.cells.B1, "202");
        assert.equal(fresh.preview.cells.Z9, undefined);
      },
    );
    await t.test(
      "snapshots restore content while keeping a pre-restore backup",
      async () => {
        assert.equal(
          (
            await owner.request("/files/" + file.id + "/versions", "POST", {
              label: "初始版本",
            })
          ).status,
          200,
        );
        const versions = (
          await owner.request("/files/" + file.id + "/versions")
        ).body;
        assert.equal(versions.length, 1);
        a.doc.getMap("cells").set("A1", "999");
        await delay(250);
        assert.equal(
          (await owner.request("/files/" + file.id)).body.preview.cells.A1,
          "999",
        );
        assert.equal(
          (
            await owner.request(
              `/files/${file.id}/versions/${versions[0].id}/restore`,
              "POST",
            )
          ).status,
          200,
        );
        assert.equal(
          (await owner.request("/files/" + file.id)).body.preview.cells.A1,
          "101",
        );
        assert.equal(
          (await owner.request("/files/" + file.id + "/versions")).body.length,
          2,
        );
      },
    );
  } finally {
    for (const x of [a, b, v]) {
      x.p.destroy();
      x.doc.destroy();
    }
  }
  await t.test("fresh websocket reloads persisted content", async () => {
    const p = await provider(file.id, owner.cookie);
    assert.equal(p.doc.getMap("cells").get("A1"), "101");
    assert.equal(p.doc.getMap("cells").get("B1"), "202");
    p.p.destroy();
    p.doc.destroy();
  });
  await t.test(
    "comments, link revocation and trash operate with permissions",
    async () => {
      assert.equal(
        (
          await viewer.request("/files/" + file.id + "/comments", "POST", {
            body: "请检查预算",
          })
        ).status,
        200,
      );
      assert.equal(
        (await owner.request("/files/" + file.id + "/comments")).body.length,
        1,
      );
      assert.equal(
        (await owner.request("/links/" + editLink.id, "DELETE")).status,
        200,
      );
      assert.equal(
        (await outsider.request("/links/" + editLink.id + "/join", "POST"))
          .status,
        404,
      );
      assert.equal(
        (await owner.request("/files/" + file.id, "PATCH", { deleted: true }))
          .status,
        200,
      );
      assert.equal((await editor.request("/files/" + file.id)).status, 403);
      assert.equal(
        (await owner.request("/files/" + file.id, "PATCH", { deleted: false }))
          .status,
        200,
      );
      assert.equal((await owner.request("/files/" + file.id)).status, 200);
    },
  );
  await t.test(
    "Word text edits merge across authenticated clients",
    async () => {
      const word = (
        await owner.request("/files", "POST", {
          teamId: team,
          name: "协作文档验证",
          type: "word",
          template: true,
        })
      ).body;
      const link = (
        await owner.request("/links", "POST", { fileId: word.id, role: "edit" })
      ).body;
      await editor.request("/links/" + link.id + "/join", "POST");
      const a = await provider(word.id, owner.cookie),
        b = await provider(word.id, editor.cookie);
      try {
        const ta = (a.doc.getXmlFragment("default").get(0) as Y.XmlElement).get(
          0,
        ) as Y.XmlText;
        const tb = (b.doc.getXmlFragment("default").get(0) as Y.XmlElement).get(
          0,
        ) as Y.XmlText;
        ta.insert(0, "来自 A 的修改 ");
        tb.insert(tb.length, " 来自 B 的修改");
        for (let i = 0; i < 30; i++) {
          if (
            ta.toString().includes("来自 B") &&
            tb.toString().includes("来自 A")
          )
            break;
          await delay(100);
        }
        assert(ta.toString().includes("来自 B"));
        assert(tb.toString().includes("来自 A"));
        assert.equal(ta.toString(), tb.toString());
        assert.equal((await owner.request("/files/" + word.id + "/versions", "POST", { label: "协作验证" })).status, 200);
        const saved = (await owner.request("/files/" + word.id)).body;
        assert(JSON.stringify(saved.preview).includes("来自 A"));
        assert(JSON.stringify(saved.preview).includes("来自 B"));
      } finally {
        a.p.destroy();
        a.doc.destroy();
        b.p.destroy();
        b.doc.destroy();
      }
    },
  );
  await t.test("only authorized users can purge a trashed file and its dependent records", async () => {
    const doomed = (await owner.request("/files", "POST", { teamId: team, name: "清理测试", type: "word" })).body;
    const path = "/files/" + doomed.id;
    const link = (await owner.request("/links", "POST", { fileId: doomed.id, role: "edit" })).body;
    assert.equal((await editor.request("/links/" + link.id + "/join", "POST")).status, 200);
    assert.equal((await owner.request(path + "/comments", "POST", { body: "测试评论" })).status, 200);
    assert.equal((await owner.request(path + "/versions", "POST", { label: "测试版本" })).status, 200);
    assert.equal((await owner.request(path, "DELETE")).status, 409);
    assert.equal((await owner.request(path, "PATCH", { deleted: true })).status, 200);
    assert.equal((await editor.request(path, "DELETE")).status, 403);
    assert.equal((await owner.request(path, "DELETE")).status, 200);
    assert.equal((await owner.request(path)).status, 404);
    assert.equal((await owner.request(path, "PATCH", { deleted: false })).status, 404);
    assert.equal((await owner.request("/links/" + link.id)).status, 404);
  });
  await t.test("direct file access can be downgraded and revoked", async () => {
    const user = (await editor.request("/me")).body.user;
    assert.equal(
      (
        await owner.request(`/files/${file.id}/access/${user.id}`, "PATCH", {
          role: "view",
        })
      ).status,
      200,
    );
    assert.equal(
      (await editor.request("/files/" + file.id)).body.permission,
      "view",
    );
    assert.equal(
      (await editor.request("/files/" + file.id, "PATCH", { name: "denied" }))
        .status,
      403,
    );
    assert.equal(
      (await owner.request(`/files/${file.id}/access/${user.id}`, "DELETE"))
        .status,
      200,
    );
    assert.equal((await editor.request("/files/" + file.id)).status, 403);
  });
  await t.test(
    "team invitation and member downgrade are enforced",
    async () => {
      const invite = (
        await owner.request("/links", "POST", { teamId: team, role: "edit" })
      ).body;
      await outsider.request("/links/" + invite.id + "/join", "POST");
      const o = (await outsider.request("/me")).body.user;
      assert.equal(
        (await outsider.request("/teams/" + team + "/files")).status,
        200,
      );
      await owner.request(`/teams/${team}/members/${o.id}`, "PATCH", {
        role: "viewer",
      });
      assert.equal(
        (
          await outsider.request("/files", "POST", {
            teamId: team,
            name: "不允许",
            type: "word",
          })
        ).status,
        403,
      );
      assert.equal(
        (
          await outsider.request("/links", "POST", {
            teamId: team,
            role: "edit",
          })
        ).status,
        403,
      );
    },
  );
});
