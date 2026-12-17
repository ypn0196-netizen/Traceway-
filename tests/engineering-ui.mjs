// Run only against disposable files, a synthetic draft and a local-only fixture.
import { strict as assert } from 'node:assert';
import fs from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { chromium } from 'playwright-core';
import { build } from 'esbuild';
const tmp = await fs.mkdtemp(join(tmpdir(), 'tw-ui-'));
// "node --import tsx tests/engineering-ui.mjs --source" compiles just the
// browser under a disposable root, without touching another build in dist.
const sourceMode = process.argv.includes('--source');
const { Traceway } = sourceMode ? await import('../src/server/service.ts') : await import('../dist/core.mjs');
const sample = join(tmp, 'project'),
  images = resolve(sourceMode ? '.run/engineering-chat-review' : '.run/engineering-review');
const assets = sourceMode ? join(tmp, 'assets') : resolve('dist');
if (sourceMode) {
  await fs.cp(resolve('playground'), join(assets, 'playground'), { recursive: true });
  await fs.mkdir(join(assets, 'ui'), { recursive: true });
  for (const file of ['index.html', 'mark.svg'])
    await fs.copyFile(resolve('src/ui', file), join(assets, 'ui', file));
  await build({
    entryPoints: ['src/ui/app.tsx'],
    outfile: join(assets, 'ui', 'app.js'),
    platform: 'browser',
    target: 'chrome116',
    charset: 'utf8',
    jsx: 'automatic',
    bundle: true,
    minify: true,
    define: { 'process.env.NODE_ENV': '"production"' },
  });
}
await fs.mkdir(images, { recursive: true });
await fs.mkdir(sample);
await fs.writeFile(
  join(sample, 'package.json'),
  JSON.stringify({
    name: 'Storefront',
    scripts: { test: 'node --test unit.mjs', check: 'node -e "setTimeout(()=>{},12000)"' },
  }),
);
await fs.writeFile(join(sample, 'unit.mjs'), "import {test} from 'node:test'; test('successful',()=>{});");
await fs.writeFile(join(sample, 'Order.ts'), 'export function placeOrder(){return 10}\n');
await fs.writeFile(join(sample, 'main.ts'), "import {placeOrder} from './Order';export const id=placeOrder();");
const service = new Traceway({
  root: sample,
  assets,
  home: join(tmp, 'home'),
  port: 0,
  channel: { info: () => ({ connected: true, model: 'fixture-model' }) },
  history: { directory: async (id) => (id === 'fixture-chat' ? sample : undefined) },
  demo: false,
  dsh: true,
});
const specialists = [];
service.engine.host = {
  canGuard: true,
  canRoute: true,
  dispose() {},
  models: async () => [
    { id: 'fixture/light', label: '演练轻量模型' },
    { id: 'fixture/deep', label: '演练深度模型' },
  ],
  async dispatch(_dir, kind, title, prompt, _settings, model, signal, created) {
    assert.equal(kind, 'review');
    assert.match(prompt, /快速上手指南/);
    signal.throwIfAborted();
    const id = randomUUID();
    created(id, model);
    specialists.push({ title, model });
    return '交付样例 · ' + title;
  },
};
await service.start();
const project = service.defaultProject;
service.engine.recordTurn(project, {
  key: randomUUID(),
  seq: 14,
  session: 'fixture-chat',
  turn: 4,
  at: Date.now(),
  total: 1,
  partial: false,
  files: [{ path: 'Order.ts', added: 1, deleted: 0 }],
});
let source = sourceMode
  ? await (await import('../scripts/chat-client.mjs')).clientSource()
  : await fs.readFile('dist/client.js', 'utf8');
// The harness supplies the protocol only. No production auth is used or changed.
source = source.replace(/const desktop\s*=\s*window.location.protocol[^;]*;/, 'const desktop = true;');
const entry = `import * as React from 'react'; import * as DOM from 'react-dom'; import * as JSX from 'react/jsx-runtime'; import {createRoot} from 'react-dom/client';
const slots=new Map();const draft=document.querySelector('#draft');
const ctx={slots:{inject:(_,fn)=>fn(),register:(o,c)=>slots.set(o.name,[o,c])},sessions:{scope:()=>({get:()=>({input:{for:()=>({state:{getSnapshot:()=>({draft:draft.value})},actions:{captureInsertion:()=>({end:draft.value.length}),insertText:v=>{draft.value+=v;return true;}}})}})})},layout:{panelInfo:{subscribe:()=>()=>{}}},effect:fn=>fn()};
window.__ModuleLoader__={load:descriptor=>descriptor.factory(key=>({'react':React,'react/jsx-runtime':JSX,'react-dom':DOM})[key]).apply(ctx)};
${source}
const mount=(name,selector,args)=>{const [slot,C]=slots.get(name);createRoot(document.querySelector(selector)).render(React.createElement(C,{...slot.inject('fixture-chat'),...args}))};
mount('conversation.composer.dock','#dock',{});
mount('conversation.chat.turnTail','#tail',{turn:{data:new Map([['deliverables',{changes:{seq:14}}]])}});
`;
const bundled = (
  await build({
    stdin: { contents: entry, resolveDir: process.cwd(), loader: 'js' },
    bundle: true,
    platform: 'browser',
    write: false,
    define: { 'process.env.NODE_ENV': '"production"' },
  })
).outputFiles[0].contents;
const server = createServer((req, res) => {
  if (req.url.startsWith('/traceway/workbench/')) {
    void service.serveDesktop(req, res);
    return;
  }
  if (req.url.startsWith('/traceway/companion?')) {
    const p = new URL(req.url, 'http://localhost').searchParams;
    const state = service.engine.turnStatus(p.get('session') || '', Number(p.get('turnSeq')));
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(state));
    return;
  }
  if (req.url === '/fixture.js') {
    res.writeHead(200, { 'Content-Type': 'text/javascript' });
    res.end(bundled);
    return;
  }
  if (req.url === '/store') {
    res.writeHead(200, { 'Content-Type': 'text/html;charset=utf-8' });
    res.end(
      '<meta name="viewport" content="width=device-width"><p>测试商店</p><button onclick="document.querySelector(\'p\').textContent=\'已完成\'">查看订单</button>',
    );
    return;
  }
  res.writeHead(200, { 'Content-Type': 'text/html;charset=utf-8' });
  res.end(
    '<html lang="zh-CN"><body style="font:14px system-ui;padding:24px"><div id="tail"></div><textarea id="draft" style="width:78%;height:120px">已有的草稿</textarea><div id="dock"></div><script src="/fixture.js"></script></body></html>',
  );
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const url = 'http://127.0.0.1:' + server.address().port;
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 1260, height: 840 }, locale: 'zh-CN' });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(m.text().slice(0, 220));
});
page.setDefaultTimeout(7500);
const button = (scope, name) => scope.getByRole('button', { name, exact: true }).first();
const click = async (scope, name) => button(scope, name).click();
const frame = page.frameLocator('iframe[title="当前聊天的寻迹工具"]');
const panel = frame.locator('.en-body');
const shot = (name) => page.screenshot({ path: join(images, name + '.png') });
const waitResult = async () => {
  await panel.locator('.en-result-head .en-status:not(.busy)').waitFor({ timeout: 40000 });
  const text = await panel.innerText();
  if (text.includes('运行失败')) throw Error(text.slice(0, 460));
  return text;
};
const openMenu = async () => {
  await click(page, '寻迹工具');
  await page.getByRole('dialog', { name: '选择寻迹工具' }).waitFor();
};
const menuItem = async (name) =>
  page
    .getByRole('dialog', { name: '选择寻迹工具' })
    .getByRole('button', { name: new RegExp('^' + name) })
    .first()
    .click();
const back = async () => {
  await click(frame, '返回工具列表');
  await frame.getByRole('searchbox').waitFor();
};
const openTool = async (name) => {
  await frame.locator('.en-card').filter({ hasText: name }).first().click();
};
try {
  await page.goto(url);
  await button(page, '验证本轮改动').waitFor();
  await openMenu();
  await shot('01-menu');
  await menuItem('全部工具与历史记录');
  await frame.getByRole('searchbox').waitFor();
  await shot('02-tools');
  assert.equal(await frame.locator('.en-card').count(), 24);
  await openTool('结构化提问');
  await click(frame, '用输入框文字');
  await frame.getByRole('button', { name: '追加输入框文字', exact: true }).waitFor();
  assert.equal(await frame.getByLabel('希望完成什么').inputValue(), '已有的草稿');
  assert.equal(await page.locator('#draft').inputValue(), '已有的草稿');
  await click(frame, '填入样例');
  await click(frame, '生成草稿');
  await waitResult();
  // A stale conversation identifier must not result in a paste or a send.
  await panel.evaluate(() =>
    window.parent.postMessage(
      { type: 'traceway:insert', session: 'another-chat', text: 'wrong session' },
      location.origin,
    ),
  );
  await page.waitForTimeout(180);
  assert.equal(await page.locator('#draft').inputValue(), '已有的草稿');
  const editable = frame.getByLabel('可编辑的回填草稿');
  const manual = (await editable.inputValue()) + '\n额外验收条件';
  await editable.fill(manual);
  await click(frame, '最近运行');
  await frame.locator('.en-history-row').first().click();
  await waitResult();
  assert.equal(await editable.inputValue(), manual);
  await click(frame, '插入当前草稿');
  await page.locator('iframe').waitFor({ state: 'detached' });
  const draft = await page.locator('#draft').inputValue();
  assert.ok(draft.includes('已有的草稿') && draft.includes('支付失败') && draft.includes('额外验收条件'));
  console.log('PASS composer, mismatched-session rejection and unsent draft preservation');
  await openMenu();
  const search = page.getByRole('searchbox', { name: '搜索聊天工具' });
  await search.fill('多agent');
  await search.press('Enter');
  await click(frame, '写作示例');
  await frame.getByLabel('补充材料').fill('资料仅用于本次预览。');
  await frame.getByText('调整各角色的模型').click();
  await frame.getByRole('combobox', { name: /责任编辑/ }).selectOption('fixture/deep');
  await click(frame, '预览分工');
  assert.match(await waitResult(), /责任编辑/);
  assert.equal(specialists.length, 0);
  await shot('10-preview');
  await click(frame, '按此分工启动');
  await click(frame, '取消');
  assert.equal(specialists.length, 0);
  await click(frame, '最近运行');
  await frame.locator('.en-history-row').filter({ hasText: '写作交付' }).first().click();
  await waitResult();
  await click(frame, '按此分工启动');
  await click(frame, '确认执行');
  await panel.getByText('最终交付', { exact: true }).first().waitFor({ timeout: 10000 });
  await waitResult();
  assert.equal(specialists.length, 5);
  assert.equal(specialists.at(-1).model, 'fixture/deep');
  assert.equal(specialists.filter((s) => s.title.includes('责任编辑')).length, 1);
  await shot('11-specialists');
  await page
    .getByRole('button', { name: /返回聊天/ })
    .first()
    .click();
  await page.locator('iframe').waitFor({ state: 'detached' });
  assert.equal(await page.locator('#draft').inputValue(), draft);
  console.log(
    'PASS specialist preview and cancellation create no sessions, dispatch preserves the selected role model',
  );
  await click(page, '验证本轮改动');
  await frame.locator('.en-change').waitFor();
  await shot('03-verify');
  await click(panel, '运行检查');
  await click(frame, '确认执行');
  assert.match(await waitResult(), /1 项通过/);
  await shot('04-result');
  await page
    .getByRole('button', { name: /返回聊天/ })
    .first()
    .click();
  await page.locator('iframe').waitFor({ state: 'detached' });
  const status = page.getByTitle('查看本轮运行报告');
  await status.waitFor();
  assert.match(await status.innerText(), /运行检查/);
  await status.click();
  assert.match(await waitResult(), /1 项通过/);
  await panel.locator('.en-attachment-line button').first().click();
  await panel.locator('.en-attachment .en-output').first().waitFor();
  await panel.getByText('复制附件内容').first().waitFor();
  await shot('12-report');
  await fs.writeFile(join(sample, 'Order.ts'), 'export function placeOrder(){return 11}\n');
  await click(frame, '最近运行');
  await frame.locator('.en-history-row').filter({ hasText: '运行检查' }).first().click();
  await panel.getByText('结果已过期', { exact: true }).waitFor();
  // A report from a different conversation can be read, never pasted into the active draft.
  const other = await service.engine.start(
    project,
    'prompt',
    { session: 'other-chat', goal: '仅限原会话的草稿' },
    randomUUID(),
  );
  for (let n = 0; n < 70 && other.status === 'running'; n++) await page.waitForTimeout(40);
  await click(frame, '最近运行');
  await frame.getByRole('searchbox', { name: '查找运行记录' }).fill('仅限原会话的草稿');
  await frame.locator('.en-history-row').first().click();
  await waitResult();
  assert.equal(await button(panel, '插入当前草稿').count(), 0);
  await frame.getByText('来源与当前会话不同，可先复制核对').waitFor();
  await back();
  await openTool('运行检查');
  await frame.getByLabel('运行脚本').selectOption('check');
  await click(panel, '运行检查');
  await click(frame, '确认执行');
  await click(panel, '停止');
  assert.match(await waitResult(), /已取消/);
  console.log('PASS turn status, bound report link, file preview and cancellation');
  await back();
  await openTool('需求拆解');
  await click(frame, '填入样例');
  await click(frame, '拆解需求');
  assert.match(await waitResult(), /REQ-001/);
  await shot('05-prd');
  await back();
  await openTool('任务与用量');
  await panel
    .getByText(/REQ-001/)
    .first()
    .waitFor();
  await back();
  await openTool('模拟数据');
  await click(frame, '填入样例');
  await click(frame, '生成测试数据');
  assert.match(await waitResult(), /SQLite/i);
  await back();
  await openTool('架构与时序图');
  await click(frame, '生成关系图');
  await waitResult();
  await frame.getByRole('img', { name: '项目关系图' }).waitFor();
  await back();
  await openTool('页面走查');
  await frame.getByLabel('本机页面地址').fill(url + '/store');
  await frame.getByLabel('走查步骤').fill('出现 测试商店\n点击 查看订单\n出现 已完成');
  await click(frame, '运行走查');
  await click(frame, '确认执行');
  const checked = await waitResult();
  assert.match(checked, /已完成/);
  assert.equal(await frame.locator('.en-gallery img').count(), 2);
  await shot('06-journey');
  await back();
  await openTool('数据脱敏');
  await click(frame, '填入样例');
  await click(frame, '生成脱敏副本');
  assert.doesNotMatch(await waitResult(), /13800000000/);
  await back();
  await openTool('会话交接');
  await click(frame, '生成交接单');
  await waitResult();
  await back();
  await openTool('代码模板');
  await click(frame, '生成代码');
  await waitResult();
  await back();
  await openTool('接口契约');
  await click(frame, '填入样例');
  await click(frame, '生成与核对');
  await waitResult();
  await back();
  await openTool('日志回溯');
  await click(frame, '填入样例');
  await click(frame, '分析日志');
  assert.match(await waitResult(), /TS2322/);
  await back();
  await openTool('社区巡检');
  await click(frame, '填入样例');
  await click(frame, '整理待办');
  assert.match(await waitResult(), /优先核实/);
  await back();
  await openTool('模型与保护');
  await click(frame, '保存项目设置');
  await click(frame, '确认执行');
  await frame.getByText('已保存在当前项目').waitFor();
  await back();
  await click(frame, '最近运行');
  await frame.locator('.en-history-row').first().waitFor();
  await shot('07-history');
  await back();
  await page.setViewportSize({ width: 390, height: 760 });
  await page.waitForTimeout(300);
  await shot('08-narrow');
  const extent = await panel.evaluate((el) => el.scrollWidth - el.clientWidth);
  assert.ok(extent <= 2, 'horizontal overflow ' + extent);
  await openTool('项目体检');
  await click(frame, '开始体检');
  await waitResult();
  await shot('09-narrow-result');
  assert.ok((await panel.evaluate((el) => el.scrollWidth - el.clientWidth)) <= 2);
  assert.deepEqual(errors, []);
  console.log(
    'PASS desktop tool catalog, PRD and board, execution, charts, browser evidence, masking, reports, cancellation controls and narrow layout',
  );
} catch (e) {
  await shot('failure').catch(() => {});
  console.error(
    'UI failure',
    String(e),
    errors,
    await panel
      .innerText({ timeout: 1200 })
      .then((s) => s.slice(0, 900))
      .catch(() => ''),
  );
  throw e;
} finally {
  await browser.close();
  server.closeAllConnections();
  server.close();
  await service.stop();
  await fs.rm(tmp, { force: true, recursive: true, maxRetries: 3, retryDelay: 150 });
}
