import { test, expect } from '@playwright/test';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { once } from 'node:events';
import JSZip from 'jszip';
import * as XLSX from 'xlsx';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkToolbarIcons } from './toolbar-icons.ts';

// Real packaged renderer, fresh local library, no external services.
async function openEditor(page, kind, task) {
  const tmp = await mkdtemp(join(tmpdir(), 'togedoc-editor-'));
  const guard = join(tmp, 'egress');
  const portProbe = createServer().listen(0, '127.0.0.1');
  await once(portProbe, 'listening');
  const port = String(portProbe.address().port);
  await new Promise(resolve => portProbe.close(resolve));
  const base = 'http://127.0.0.1:' + port;
  const server = spawn(process.execPath, ['--import', './e2e/no-network.mjs', 'harness/server.mjs'], {
    stdio: 'ignore',
    env: { PATH: process.env.PATH, SYSTEMROOT: process.env.SYSTEMROOT, PORT: port, HOME: tmp,
      TEST_GUARD: guard, TOGEDOC_TEAM_STATE_DIR: join(tmp, 'team') },
  });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    await expect.poll(() => fetch(base).then(r => r.ok).catch(() => false), {timeout:15000}).toBe(true);
    await page.route('**/*', route => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
    await page.goto(base);
    await page.locator('.office-create-grid .office-create-card.' + kind).click();
    await checkToolbarIcons(page);
    const button = name => page.getByRole('button', {name, exact:true});
    const field = name => page.getByLabel(name, {exact:true});
    const tab = name => page.locator('.office-ribbon-section').getByText(name, {exact:true}).click();
    const submit = () => page.locator('dialog[open] button[type="submit"]').click();
    await task({ button, field, tab, submit });
    expect(errors).toEqual([]);
    expect(existsSync(guard)).toBe(false);
  } finally {
    if (server.exitCode === null && !server.signalCode) {
      const done = once(server, 'exit');
      server.kill();
      await done;
    }
    await rm(tmp, {recursive:true, force:true});
  }
}

test('mind outline, branch operations, task list, focus and export', async ({ page }) => {
  await openEditor(page,'mind',async ({ button, field, tab, submit }) => {
    const nodes = page.locator('.mind-node');
    const count = await nodes.count();
    await button('查找工具').click();
    await field('搜索工具名称或分类').fill('批量添加');
    await page.locator('dialog .office-finder-result:enabled').click();
    await field('粘贴大纲').fill('计划 A\n  - [ ] 访谈\n  - [x] 调研\n计划 B');
    await expect(page.locator('.office-outline-preview div')).toHaveCount(4);
    await submit();
    await expect(nodes).toHaveCount(count + 4);
    await button('计划 A').click();
    await tab('分支整理');
    await button('复制整个分支').click();
    await expect(nodes).toHaveCount(count + 7);
    await field('主题名称').fill('计划 C');
    await button('计划 C').click();
    await button('下移分支').click();
    await tab('主题与分支');
    await button('撤销').click();
    await button('重做').click();
    await expect(nodes).toHaveCount(count + 7);
    await tab('标记与关系');
    await button('任务清单').click();
    await expect(page.locator('dialog .mind-search-row')).toHaveCount(4);
    await page.locator('dialog input[type=checkbox]').first().check();
    await expect(page.locator('dialog progress')).toHaveJSProperty('value',3);
    await button('关闭').click();
    await button('计划 C').click();
    await tab('视图');
    await button('专注所选分支').click();
    await expect(nodes).toHaveCount(3);
    await button('返回完整导图').click();
    await expect(nodes).toHaveCount(count + 7);
    await tab('结构与样式');
    await field('导图结构').selectOption('timeline');
    await field('导图结构').selectOption('tree');
    await tab('主题与分支');
    await button('查找主题').click();
    await field('关键词').fill('访谈');
    await expect(page.locator('dialog .mind-search-row')).toHaveCount(2);
    await page.locator('dialog .office-result-link').last().click();
    await expect(field('主题名称')).toHaveValue('访谈');
    await tab('视图');
    await button('计划 B').click();
    await button('导出为 Office 文件').click();
    await field('导出内容').selectOption('tasks');
    await field('导出范围').selectOption('branch');
    await expect(page.locator('dialog[open] button[type=submit]')).toBeDisabled();
    await field('导出范围').selectOption('all');
    await expect(page.locator('dialog .office-outline-preview div')).toHaveCount(4);
    const table = page.waitForEvent('download');
    await submit();
    const xlsx = await table;
    expect(xlsx.suggestedFilename()).toMatch(/\.xlsx$/);
    const workbook = XLSX.read(await readFile(await xlsx.path()), {type:'buffer'});
    const sheet = workbook.Sheets[workbook.SheetNames[0]];
    expect(sheet.A1.v).toBe('主题');
    expect(sheet.A2.v).toBe('访谈');
    expect(sheet.A5.v).toBe('调研');
    expect(sheet.A6).toBeUndefined();
    await button('计划 C').click();
    await button('导出为 Office 文件').click();
    await field('导出范围').selectOption('branch');
    await expect(field('包含主题备注')).not.toBeChecked();
    const deck = page.waitForEvent('download');
    await submit();
    const pptx = await deck;
    expect(pptx.suggestedFilename()).toMatch(/\.pptx$/);
    const zip = await JSZip.loadAsync(await readFile(await pptx.path()));
    expect(await zip.file('ppt/slides/slide1.xml').async('string')).toContain('计划 C');
    expect(await zip.file('ppt/slides/slide2.xml').async('string')).toContain('访谈');
    expect(zip.file('ppt/slides/slide3.xml')).toBeNull();
    for (const [name,ext] of [['导出 PNG 图片','png'],['导出 PDF 文档','pdf'],['导出 Markdown 大纲 (.md)','md']]) {
      const wait = page.waitForEvent('download');
      await button(name).click();
      const downloaded = await wait;
      expect(downloaded.suggestedFilename()).toMatch(new RegExp('\\.'+ext+'$'));
      expect(await downloaded.failure()).toBeNull();
    }
  });
});

test('sheet ranges, relative fill, rules, grouped output and structural changes', async ({ page }) => {
  await openEditor(page,'sheet',async ({ field, button, tab, submit }) => {
    const cell = ref => page.locator('[data-cell="'+ref+'"] input');
    const select = async ref => {
      await field('单元格地址').fill(ref);
      await field('单元格地址').press('Enter');
    };
    const input = async (ref, value) => {
      await cell(ref).fill(value);
      await cell(ref).press('Enter');
    };
    await input('A1','区域');
    await input('B1','数量');
    await input('C1','小计');
    await input('A2','北区');
    await input('A3','南区');
    await input('A4','北区');
    await input('B2','2');
    await input('B3','5');
    await input('B4','7');
    await input('C2','=B2*$B$2');
    await cell('C2').click();
    await cell('C4').click({modifiers:['Shift']});
    await expect(field('单元格地址')).toHaveValue('C2:C4');
    await tab('区域与填充');
    await button('向下填充').click();
    await expect(cell('C4')).toHaveValue('14');
    await expect(page.locator('.sheet-selection-stats')).toContainText('求和28');
    await tab('单元格样式');
    await button('单元格加粗').click();
    await expect(cell('C3')).toHaveCSS('font-weight','700');
    await select('A2:A4');
    await button('查找工具').click();
    await field('搜索工具名称或分类').fill('条件格式');
    await field('搜索工具名称或分类').press('Enter');
    await submit();
    await expect(page.locator('td.sheet-matched')).toHaveCount(2);
    await select('A1:C4');
    await button('分组汇总').click();
    await expect(page.locator('dialog .sheet-report-preview')).toContainText('北区18');
    await submit();
    await expect(cell('B2')).toHaveValue('18');
    await expect(cell('B3')).toHaveValue('10');
    await page.locator('.sheet-tab').first().click();
    await expect(cell('C4')).toHaveValue('14');
    await select('B2');
    await tab('区域与填充');
    await button('在上方插入行').click();
    await expect(cell('C5')).toHaveValue('14');
    await cell('C5').focus();
    await expect(field('公式栏')).toHaveValue('=B5*$B$3');
    await select('D2');
    await tab('常用与公式');
    await button('函数助手').click();
    await field('公式函数').selectOption('SUMIF');
    await field('公式表达式').fill('=SUMIF(A3:A5,"北区",B3:B5)');
    await expect(page.locator('.sheet-formula-result')).toContainText('9');
    await submit();
    await expect(cell('D2')).toHaveValue('9');
    await button('撤销单元格或工作表修改').click();
    await expect(cell('D2')).toHaveValue('');
    await button('重做单元格或工作表修改').click();
    await expect(cell('D2')).toHaveValue('9');
    await select('B3:C5');
    const clip = await page.locator('.sheet-scroll').evaluate(grid => {
      const clipboardData = new DataTransfer();
      grid.dispatchEvent(new ClipboardEvent('copy',{bubbles:true,cancelable:true,clipboardData}));
      return clipboardData.types.map(type => [type,clipboardData.getData(type)]);
    });
    await select('E3');
    await cell('E3').evaluate((input,data) => {
      const clipboardData = new DataTransfer();
      for (const [type,content] of data) clipboardData.setData(type,content);
      input.dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData}));
    },clip);
    await expect(field('单元格地址')).toHaveValue('E3:F5');
    await expect(cell('F5')).toHaveValue('14');
    await expect(cell('F5')).toHaveCSS('font-weight','700');
    await cell('F5').focus();
    await expect(field('公式栏')).toHaveValue('=E5*$B$3');
  });
});

test('slide templates, multi-object edits, navigation and review lock', async ({ page }) => {
  await openEditor(page,'slide',async ({ field, button, tab, submit }) => {
    const pages = page.locator('.slide-thumb');
    const n = await pages.count();
    await field('幻灯片标题').fill('发布计划');
    await field('幻灯片标题').press('Alt+Slash');
    await field('搜索工具名称或分类').fill('模板页');
    await field('搜索工具名称或分类').press('Enter');
    await expect(page.locator('dialog .slide-gallery-option')).toHaveCount(6);
    await button('核心指标').click();
    await expect(pages).toHaveCount(n+1);
    const objects = page.locator('.slide-canvas .slide-object-editable');
    await expect(objects).toHaveCount(9);
    await objects.first().click();
    await button('拖动调整对象大小').press('ArrowRight');
    expect(await objects.first().evaluate(el => el.style.width)).toBe('27%');
    await objects.nth(3).click({modifiers:['Shift']});
    await objects.nth(6).click({modifiers:['Shift']});
    const picked = page.locator('.slide-canvas .slide-object-editable[aria-pressed=true]');
    await expect(picked).toHaveCount(3);
    const activeMini = pages.locator('[aria-hidden=true].slide-mini').last().locator('.slide-mini-part');
    await expect(activeMini).toHaveCount(9);
    const before = await picked.evaluateAll(nodes=>nodes.map(el=>parseFloat(el.style.top)));
    await picked.first().press('ArrowDown');
    expect(await picked.evaluateAll(nodes=>nodes.map(el=>parseFloat(el.style.top)))).toEqual(before.map(n=>n+1));
    expect(await activeMini.first().evaluate(el=>parseFloat(el.style.top))).toEqual(before[0]+1);
    await tab('对齐与分布');
    await button('统一宽度').click();
    expect(await picked.evaluateAll(nodes => nodes.map(el => el.style.width))).toEqual(['27%','27%','27%']);
    await button('横向等间距').click();
    await button('底端对齐').click();
    await tab('动画');
    await button('所选对象依次淡入').click();
    await button('动画窗格').click();
    await expect(page.locator('dialog .office-version-row')).toHaveCount(3);
    await button('关闭').click();
    await tab('视图与排列');
    await button('复制对象').click();
    await expect(objects).toHaveCount(12);
    await button('删除对象').click();
    await expect(objects).toHaveCount(9);
    await tab('开始与节');
    await button('撤销').click();
    await expect(objects).toHaveCount(12);
    await button('重做').click();
    await expect(objects).toHaveCount(9);
    await button('从大纲生成多页').click();
    await field('粘贴大纲').fill('# 本期计划\n- 决策\n# 交付内容\n- 时间安排');
    await submit();
    await expect(pages).toHaveCount(n+3);
    await expect(field('幻灯片标题')).toHaveValue('本期计划');
    await expect(field('幻灯片正文')).toHaveValue('决策');
    await button('插入可跳转目录').click();
    await tab('放映');
    await button('从当前页放映').click();
    await expect(page.locator('.slide-projection-canvas h2')).toHaveText('目录');
    await page.locator('.slide-projection-canvas .slide-object').filter({hasText:'交付内容'}).locator('button').click();
    await expect(page.locator('.slide-projection-canvas h2')).toHaveText('交付内容');
    await button('退出放映').click();
    await tab('审阅');
    await button('限制编辑或解除演示定稿').click();
    await submit();
    await expect(field('幻灯片标题')).toHaveJSProperty('readOnly',true);
    await tab('开始与节');
    await button('插入模板页').click();
    await expect(page.locator('.slide-gallery')).toHaveCount(0);
    await expect(button('撤销')).toBeDisabled();
    await expect(pages).toHaveCount(n+4);
  });
});
