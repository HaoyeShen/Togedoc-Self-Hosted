import { test, expect } from '@playwright/test';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';

test('console access is local, single-use and survives planned maintenance', async ({page, context})=>{
  const tmp = await mkdtemp(join(tmpdir(),'togedoc-console-'));
  const python = process.env.PYTHON_EXECUTABLE || 'python3';
  const probe = createServer().listen(0,'127.0.0.1');
  await once(probe,'listening');
  const port = String(probe.address().port);
  await new Promise(resolve=>probe.close(resolve));
  const base = 'http://127.0.0.1:'+port;
  const env = {
    PATH:process.env.PATH, HOME:tmp, SYSTEMROOT:process.env.SYSTEMROOT,
    PORT:port, APP_ORIGIN:base, TEST_GUARD:join(tmp,'egress'), DATA_DIR:join(tmp,'e2e-site-console'),
    ORGANIZATION_NAME:'澄光工作室',
  };
  const child = spawn(python,['-m','e2e.site'],{env,stdio:['ignore','ignore','inherit']});
  const management = (...args)=>execFileSync(python,['-m','python_server.manage','console',...args],{env,encoding:'utf8'}).trim().split(/\r?\n/).at(-1);
  const btn = name=>page.getByRole('button',{name,exact:true});
  const outside=[],errors=[];
  const capture = async name=>{
    if (process.env.DOCS_SCREENSHOT !== '1')return;
    const toast=page.locator('.org-toast button');
    if (await toast.count()) await toast.click();
    await page.mouse.move(1,1);
    await page.evaluate(()=>document.fonts.ready);
    await page.screenshot({path:'docs/'+name+'.png',animations:'disabled'});
  };
  try {
    await expect.poll(()=>fetch(base+'/api/health').then(r=>r.ok).catch(()=>false),{timeout:15000}).toBeTruthy();
    await context.route('**/*',r=>{
      if(new URL(r.request().url()).origin===base)return r.continue();
      outside.push(new URL(r.request().url()).origin);
      return r.abort();
    });
    page.on('pageerror',e=>errors.push(e.name));
    page.on('console',msg=>{if (msg.type()==='error' && /content security policy/i.test(msg.text())) errors.push('CSP');});
    await page.goto(base+'/admin/');
    await expect(btn('进入控制台')).toBeVisible();
    await capture('admin-access');
    const code=management();
    const field=page.getByLabel('授权码',{exact:true});
    await field.fill(code);
    await btn('进入控制台').click();
    await expect(page.getByRole('heading',{name:env.ORGANIZATION_NAME})).toBeVisible();
    // A second use cannot authorize another browser.
    const replay = await fetch(base+'/admin/api',{method:'POST',headers:{Origin:base,'X-Togedoc-Console':'1','Content-Type':'application/json'},body:JSON.stringify({action:'login',code})});
    expect(replay.status).toBe(401);
    await btn('生成邀请码').click();
    await btn('确认').click();
    await expect(page.getByRole('heading',{name:'邀请码已生成'})).toBeVisible();
    await btn('完成').click();
    await btn('邀请').click();
    await expect(page.getByText('待使用')).toBeVisible();
    await btn('撤销邀请').click();
    await btn('确认').click();
    await expect(page.getByText('已撤销')).toBeVisible();
    await btn('站点设置').click();
    await btn('暂停注册').click();
    await btn('确认').click();
    await expect.poll(()=>fetch(base+'/api/health').then(r=>r.json()).then(x=>x.registrationClosed)).toBe(true);
    await btn('仅限邀请').click();
    await btn('确认').click();
    await expect.poll(()=>fetch(base+'/api/health').then(r=>r.json()).then(x=>x.inviteOnly && !x.registrationClosed)).toBe(true);
    await btn('调整容量').click();
    await page.getByRole('spinbutton').fill('768');
    await btn('确认').click();
    await expect(page.getByText('768 MiB')).toBeVisible();
    await btn('备份数据库').click();
    await btn('确认').click();
    await expect(page.getByText('数据库已备份')).toBeVisible();
    await btn('开始维护').click();
    await btn('确认').click();
    await expect(btn('结束维护')).toBeVisible();
    expect((await fetch(base+'/api/health')).status).toBe(503);
    await page.reload();
    await expect(page.getByText('维护中',{exact:true})).toBeVisible();
    await page.locator('nav').getByRole('button',{name:'站点设置',exact:true}).click();
    await btn('结束维护').click();
    await btn('确认').click();
    await expect(btn('开始维护')).toBeVisible();
    expect((await fetch(base+'/api/health')).ok).toBe(true);
    await btn('概览').click();
    await expect(page.locator('.org-record').first()).toBeVisible();
    await capture('console');
    await btn('切换到深色模式').click();
    await expect(page.locator('html')).toHaveAttribute('data-scheme','dark');
    await page.setViewportSize({width:390,height:844});
    const fits=()=>page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1);
    for(const name of ['概览','操作记录','成员','邀请','站点设置']){
      await btn(name).click();
      await expect.poll(fits).toBeTruthy();
    }
    await capture('console-mobile');
    await page.setViewportSize({width:1280,height:825});
    for (const [label,heading] of [['English','Site settings'],['繁體中文','網站設定'],['日本語','サイト設定'],['简体中文','站点设置']]) {
      await page.locator('.lang-trigger').click();
      await page.getByRole('menuitemradio',{name:label,exact:true}).click();
      await expect(page.getByRole('heading',{level:1})).toHaveText(heading);
    }
    management('--revoke-all');
    await btn('刷新').click();
    await expect(btn('进入控制台')).toBeVisible();
    expect(errors).toEqual([]);
    expect(outside).toEqual([]);
    expect(existsSync(env.TEST_GUARD)).toBe(false);
  } finally {
    if(child.exitCode===null && child.signalCode===null){const ended=once(child,'exit');child.kill();await ended;}
    await rm(tmp,{recursive:true,force:true});
  }
});
