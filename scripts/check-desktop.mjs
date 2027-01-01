// Launch a packaged client with a throwaway profile. No installed account or document is opened.
import { _electron as electron, expect } from '@playwright/test';
import { mkdtemp, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { existsSync } from 'node:fs';

const executablePath = process.argv[2] && resolve(process.argv[2]);
if (!executablePath) throw Error('Supply a packaged Electron executable path.');
const profile = await mkdtemp(join(tmpdir(), 'togedoc-client-check-'));
const server = createServer(socket=>socket.destroy()).listen(0,'127.0.0.1');
await once(server,'listening');
const offlineOrigin='http://127.0.0.1:'+server.address().port;
let app, service;
try {
  const env = {...process.env, HOME:profile, TOGEDOC_TEAM_STATE_DIR:profile, TOGEDOC_TEAM_ORIGIN:''};
  delete env.ELECTRON_RUN_AS_NODE;
  app = await electron.launch({executablePath, args:['--user-data-dir='+profile, '--disable-background-networking'], env, timeout:35000});
  const page = await app.firstWindow();
  page.setDefaultTimeout(12000);
  const errors=[];
  page.on('pageerror',err=>errors.push(err.name));
  const state = await app.evaluate(({app})=>({name:app.getName(),version:app.getVersion(),dir:app.getPath('userData')}));
  assert.ok(state.dir.endsWith(profile.split(/[\\/]/).at(-1)));
  const classic = !process.argv.includes('--community');
  assert.equal(state.name,classic?'Togedoc Harness':'Togedoc Harness Community');
  await page.locator('#topbar-team-space').click();
  const form = page.locator('.team-auth');
  const address=form.getByLabel('服务器地址');
  await expect(address).toHaveValue('');
  assert.equal(await page.locator('.team-auth input[type=password]').count(),0);
  await address.fill(offlineOrigin);
  await form.getByRole('button',{name:'连接服务器'}).click();
  await expect(form.getByRole('button',{name:'连接服务器'})).toBeEnabled();
  await page.reload();
  await page.locator('#topbar-team-space').click();
  await expect(page.locator('.team-auth').getByLabel('服务器地址')).toHaveValue('');
  if (process.argv.includes('--test-site')) {
    const listener=createServer().listen(0,'127.0.0.1');
    await once(listener,'listening');
    const port=String(listener.address().port);
    await new Promise(done=>listener.close(done));
    const origin='http://127.0.0.1:'+port;
    const guard=join(profile,'egress-guard');
    service=spawn(process.env.PYTHON_EXECUTABLE || 'python3',['-m','e2e.site'],{
      stdio:'ignore',
      env:{PATH:process.env.PATH, SYSTEMROOT:process.env.SYSTEMROOT, HOME:profile,
        DATA_DIR:join(profile,'e2e-site-desktop'), PORT:port, APP_ORIGIN:origin, TEST_GUARD:guard,
        INITIAL_REGISTRATION:'invite', REGISTRATION_MODE:'local'},
    });
    let ready=false;
    for (let i=0;i<100 && !ready;i++) {
      ready=await fetch(origin+'/api/health').then(r=>r.json()).then(p=>p.selfHosted && p.ok).catch(()=>false);
      if (!ready) await delay(150);
    }
    assert.ok(ready,'local test service did not start');
    await form.getByLabel('服务器地址').fill(origin);
    await form.getByRole('button',{name:'连接服务器'}).click();
    await expect(form.getByLabel('邮箱')).toBeVisible();
    await page.reload();
    await page.locator('#topbar-team-space').click();
    await expect(form.getByLabel('邮箱')).toBeVisible();
    await form.getByRole('button',{name:'切换服务器'}).click();
    await expect(form.getByLabel('服务器地址')).toHaveValue(origin);
    await form.getByRole('button',{name:'忘记此服务器'}).click();
    await expect(form.getByLabel('服务器地址')).toHaveValue('');
    await page.reload();
    await page.locator('#topbar-team-space').click();
    await expect(form.getByLabel('服务器地址')).toHaveValue('');
    assert.equal(existsSync(guard),false);
    console.log('PASS: connect to an isolated organization, reload and forget.');
  }
  assert.deepEqual(errors,[]);
  console.log(state.name, state.version,'OK: isolated profile, offline startup, no preset server and no automatic fallback');
} finally {
  if(service && service.exitCode===null) {
    const closed=once(service,'close');
    service.kill();
    await closed;
  }
  if(app) await app.close();
  server.close();
  await rm(profile,{recursive:true,force:true});
}
