import { test, expect } from '@playwright/test';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { randomUUID } from 'node:crypto';

const python = process.env.PYTHON_EXECUTABLE || 'python3';
async function port() {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const result = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return result;
}

test('local registration and Harness work without an upstream service', async ({ page, context }) => {
  const tmp = await mkdtemp(join(tmpdir(), 'togedoc-test-'));
  const guard = join(tmp, 'egress');
  const env = {
    PATH: process.env.PATH, HOME: tmp, SYSTEMROOT: process.env.SYSTEMROOT,
    TEST_GUARD: guard, TOGEDOC_TEAM_STATE_DIR: join(tmp, 'harness'),
    DATA_DIR: join(tmp, 'e2e-site-a'), PORT: String(await port()),
    INITIAL_REGISTRATION: 'invite', REGISTRATION_MODE: 'local',
  };
  const base = 'http://127.0.0.1:' + env.PORT;
  const harnessPort = String(await port());
  const desktop = 'http://127.0.0.1:' + harnessPort;
  const children = [];
  const blocked = [];
  const errors = [];
  const boot = (bin, args, environment) => {
    const child = spawn(bin, args, { env: environment, stdio: ['ignore','ignore','inherit'] });
    children.push(child);
  };
  try {
    boot(python, ['-m', 'e2e.site'], env);
    boot(process.execPath, ['--import', './e2e/no-network.mjs', 'harness/server.mjs'], { ...env, PORT: harnessPort });
    for (const url of [base + '/api/health', desktop]) {
      await expect.poll(() => fetch(url).then(r => r.ok).catch(() => false), {timeout: 15000}).toBe(true);
    }
    const policy = await (await fetch(base + '/api/health')).json();
    expect(policy).toMatchObject({selfHosted: true, inviteOnly: true, localCaptcha: true, githubLogin: false, emailVerification: false});
    const invite = execFileSync(python, ['-m', 'python_server.manage', 'invite'], { env, encoding: 'utf8' }).trim();
    const allowed = url => [base, desktop].includes(new URL(url).origin.replace(/^ws/, 'http'));
    await context.route('**/*', route => {
      if (allowed(route.request().url())) return route.continue();
      blocked.push(new URL(route.request().url()).origin);
      return route.abort();
    });
    await context.routeWebSocket('**/*', socket => {
      if (allowed(socket.url())) socket.connectToServer();
      else { blocked.push(new URL(socket.url()).origin); socket.close(); }
    });
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(base);
    await page.getByRole('button', {name:'创建账号', exact:true}).click();
    const email = 'editor@example.org';
    const password = randomUUID();
    for (const [field, value] of Object.entries({ name:'编辑一', email, password, inviteCode:invite, answer:'483291' })) {
      await page.locator('input[name="' + field + '"]').fill(value);
    }
    await expect.poll(() => page.getByAltText('六位数字验证码').evaluate(node => node.naturalWidth)).toBeGreaterThan(20);
    const registering = page.waitForResponse(base + '/api/auth/register');
    await page.locator('form .primary.full').click();
    expect((await registering).ok()).toBe(true);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    const me = await (await page.request.get(base + '/api/me')).json();
    expect(me.user.email).toBe(email);
    const team = me.teams[0].id;
    const empty = await (await page.request.get(base + '/api/teams/' + team + '/files')).json();
    expect(Array.isArray(empty) ? empty : empty.files).toEqual([]);
    const doc = await (await page.request.post(base + '/api/files', {data:{teamId:team, type:'word', name:'跨端协作'}})).json();
    expect(doc.id).toBeTruthy();
    expect(await (await page.request.get(base + '/api/desktop-packages')).json()).toEqual({});

    if (process.env.DOCS_SCREENSHOT === '1') {
      for (const [type, name] of [['word','项目计划'],['sheet','季度预算'],['slide','产品演示'],['mind','需求梳理'],['board','设计草图'],['python','数据分析']]) {
        const created = await page.request.post(base + '/api/files', {data:{teamId:team, type, name}});
        expect(created.ok()).toBe(true);
      }
      await page.reload();
      await expect(page.getByText('季度预算',{exact:true}).first()).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({path:'docs/workspace.png', animations:'disabled'});
    }
    // A synthetic payload is sufficient to exercise authorization and HTTP range requests.
    const mockPackage = join(tmp, 'fixture.exe');
    const bytes = Buffer.concat([Buffer.from('MZ'),Buffer.alloc(1024)]);
    await writeFile(mockPackage,bytes);
    execFileSync(python,['-m','python_server.manage','install-client','windows',mockPackage],{env});
    const installer = base + '/api/desktop-packages/windows';
    expect((await fetch(installer,{method:'HEAD'})).status).toBe(401);
    const part = await page.request.get(installer,{headers:{Range:'bytes=0-63'}});
    expect(part.status()).toBe(206);
    expect((await part.body()).equals(bytes.subarray(0,64))).toBe(true);
    expect((await page.request.get(base+'/api/desktop-packages/mac')).status()).toBe(404);

    const local = await context.newPage();
    local.on('pageerror', e => errors.push(e.message));
    await local.goto(desktop);
    await local.locator('#team-space').click();
    const form = local.locator('.team-auth');
    await expect(form.getByLabel('服务器地址')).toHaveValue('');
    await form.getByLabel('服务器地址').fill(base);
    await form.getByRole('button', {name:'连接服务器'}).click();
    await form.getByLabel('邮箱').fill(email);
    await form.getByLabel('密码').fill(password);
    await expect.poll(() => form.getByAltText('六位数字验证码').evaluate(node => node.naturalWidth)).toBeGreaterThan(20);
    await form.getByLabel('人机验证').fill('483291');
    await form.getByRole('button', {name:'登录', exact:true}).click();
    await expect(local.locator('.team-account-name')).toHaveText('编辑一');
    await expect(local.getByText('跨端协作', {exact: true}).first()).toBeVisible();
    const invoke = (action, params = {}) => local.evaluate(async ({action,params,base}) => {
      const token = localStorage.getItem('togedoc-harness-community-session');
      const response = await fetch('/api/team', { method:'POST', headers:{'Content-Type':'application/json','X-Harness-Session':token},
        body: JSON.stringify({action, ...params, origin:base}) });
      if (!response.ok) throw Error('Team operation failed: ' + await response.text());
      return response.json();
    }, {action,params,base});
    const room = await invoke('room.open', {id:doc.id});
    expect(room.editable).toBe(true);
    await invoke('room.close', {room:room.room});
    const created = await invoke('file.create', {team, type:'sheet', name:'回传表格'});
    expect((await (await page.request.get(base + '/api/files/' + created.id)).json()).name).toBe('回传表格');
    // Check real editor input and content persistence, not just metadata.
    await local.locator('button.team-create-tile.word').click();
    const composer = local.locator('dialog[open]');
    await composer.getByLabel('文档名称').fill('独立云文档');
    await composer.locator('input[value=personal]').check();
    await composer.locator('button.team-primary').click();
    const localEditor = local.locator('.ProseMirror[contenteditable=true]:visible').first();
    await localEditor.click();
    await local.keyboard.insertText('存放在本组织的云文档内容');
    await local.getByRole('button',{name:'立即同步',exact:true}).click();
    const cloudId = async () => (await (await page.request.get(base + '/api/personal/team/'+team)).json()).find(f=>f.name==='独立云文档')?.id;
    await expect.poll(cloudId).toBeTruthy();
    const cloud = await cloudId();
    await local.getByRole('button',{name:'返回团队文件',exact:true}).click();
    await page.goto(base+'/file/'+cloud);
    const webEditor = page.locator('.ProseMirror[contenteditable=true]:visible').first();
    await expect(webEditor).toContainText('存放在本组织的云文档内容',{timeout:12000});

    // Exchange real edits over the live collaboration socket in both directions.
    await page.goto(base+'/file/'+doc.id);
    await local.getByRole('button',{name:'打开跨端协作',exact:true}).click();
    await expect(webEditor).toBeVisible();
    await localEditor.click();
    await local.keyboard.insertText('客户端编辑');
    await expect(webEditor).toContainText('客户端编辑',{timeout:12000});
    await webEditor.click(); await page.keyboard.press('End'); await page.keyboard.insertText('网页端回应');
    await expect(localEditor).toContainText('网页端回应',{timeout:12000});

    await local.getByRole('button',{name:'保存到服务器',exact:true}).click();
    await local.getByRole('button',{name:'返回团队文件',exact:true}).click();
    await local.reload();
    await local.locator('#team-space').click();
    await expect(local.locator('.team-account-name')).toHaveText('编辑一');
    await local.getByRole('button',{name:'退出账号'}).click();
    await form.getByRole('button',{name:'切换服务器'}).click();
    await form.getByRole('button',{name:'忘记此服务器'}).click();
    await expect(form.getByLabel('服务器地址')).toHaveValue('');
    expect(blocked).toEqual([]);
    expect(errors).toEqual([]);
    expect(existsSync(guard)).toBe(false);
  } finally {
    await Promise.all(children.map(async child => {
      if (child.exitCode !== null || child.signalCode) return;
      const done = once(child, 'exit');
      child.kill();
      await done;
    }));
    await rm(tmp, {recursive:true, force:true});
  }
});
