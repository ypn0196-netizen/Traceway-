import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { Traceway } from '../dist/core.mjs';
await mkdir('.run', { recursive: true });
const dir = await mkdtemp(resolve('.run/browser-'));
const service = await new Traceway({ port: 0, home: join(dir, 'home') }).start();
const real = join(dir, 'real project');
await mkdir(real);
await writeFile(join(real, 'Page.tsx'), 'export function Page(data) {\n  return <p>{data.title}</p>;\n}\n');
let browser;
try {
  console.log('browser artifacts', dir);
  browser = await chromium.launch({ channel: process.env.TRACEWAY_BROWSER || 'chrome', headless: true });
  const page = await browser.newPage({
    viewport: { width: 1440, height: 920 },
    locale: 'zh-CN',
    reducedMotion: 'reduce',
  });
  page.setDefaultTimeout(7000);
  const errors = [],
    failures = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('response', (r) => {
    if (r.status() >= 400 && r.url().startsWith(service.url + '/api/'))
      failures.push(r.url() + ' · ' + r.status());
  });
  const btn = (name, scope = page) => scope.getByRole('button', { name, exact: true });
  const pick = (name, scope) => btn(name, scope).first().click();
  const main = page.locator('.inspector');
  const dlg = page.locator('dialog[open]');
  const shot = (name) => page.screenshot({ path: join(dir, name + '.png') });
  const assertTitle = async (name) => {
    await page.locator('h1').filter({ hasText: name }).waitFor();
  };
  const assertSize = async () => {
    const overflow = await page.evaluate(() =>
      [
        ...document.querySelectorAll(
          'html, body, .topbar, .queue, .inspect-inner, .inspector, .detail-bar, .detail-tabs, .dialog, .player, .compare, .buttons',
        ),
      ]
        .filter((el) => el.clientWidth > 0 && el.scrollWidth - el.clientWidth > 2)
        .map((el) => [el.className, el.scrollWidth, el.clientWidth]),
    );
    assert.deepEqual(overflow, []);
  };
  async function tab(name) {
    await pick(name, main);
  }
  const firstError = 'POST /api/orders/1086/pay';
  await page.goto(service.url + '/#view=inbox');
  await assertTitle(firstError);
  await main.locator('.highlight').filter({ hasText: 'AMOUNT_UNIT_INVALID' }).waitFor();
  assert.equal(await page.locator('.ticket').count(), 6);
  const startURL = page.url();
  assert.match(startURL, /i=TW-/);
  assert.match(await main.locator('.metadata').innerText(), /发生 3 次/);
  await shot('01-inbox');
  await page.keyboard.press('g');
  await page.locator('.map-canvas').waitFor();
  assert.equal(await page.locator('.map-issue').count(), 6);
  await shot('map');
  await page.locator('.cluster.file').filter({ hasText: 'payment.mjs' }).click();
  assert.equal(await page.locator('.map-issue').count(), 1);
  await pick('取消聚焦');
  await pick('按页面聚合');
  await page.locator('.cluster.page').filter({ hasText: 'checkout' }).click();
  assert.equal(await page.locator('.map-issue').count(), 3);
  await page.locator('.map-issue').filter({ hasText: '1086/pay' }).click();
  await assertTitle(firstError);
  await page.keyboard.press('l');
  await dlg.locator('input[type=search]').fill('web/checkout.mjs:3');
  await dlg.locator('.highlight').filter({ hasText: 'Math.round' }).waitFor();
  await shot('manual');
  await pick('设为首查位置', dlg);
  await main.locator('.editor-tools code').filter({ hasText: 'checkout.mjs:3' }).waitFor();
  await pick('手动定位');
  await pick('恢复自动定位', dlg);
  await main.locator('.editor-tools code').filter({ hasText: 'payment.mjs:8' }).waitFor();
  await main.locator('.path-stop').first().click();
  await main.locator('.highlight').filter({ hasText: 'return fetch' }).waitFor();
  await pick('展开上下文');
  await main.locator('.expanded .highlight').waitFor();
  await pick('收起代码');
  await tab('现场回放');
  await page.getByLabel('选择发生记录').selectOption({ index: 1 });
  await page.getByText('正在查看较早的现场', { exact: false }).waitFor();
  await pick('播放操作记录');
  await page.locator('.replay-line[aria-current=true]').first().waitFor();
  await shot('02-timeline');
  await pick('回到最新');
  await tab('处理记录');
  await page.getByLabel('排查记录').fill('金额字段是元，服务端接收分。');
  await pick('添加记录');
  await page.locator('.activity.comment').first().waitFor();
  await pick('开始处理', main);
  await pick('开始验证', main);
  await pick('运行修复版演练');
  await pick('提交支付', dlg);
  await dlg.getByText('HTTP 200').waitFor();
  await pick('查看复测结果', dlg);
  await main.locator('.verify-signal.passed').waitFor();
  assert.equal(await main.locator('.compare .green').innerText(), 'HTTP 200');
  await shot('03-verify');
  await pick('确认解决', main);
  await main.getByText('已确认解决。', { exact: false }).waitFor();
  await page.reload();
  await assertTitle(firstError);
  assert.equal(await main.locator('.status').innerText(), '已解决');
  await pick('演练场');
  await pick('故障版本', dlg);
  await pick('提交支付', dlg);
  await dlg.getByText('HTTP 422').waitFor();
  await pick('查看问题', dlg);
  await assertTitle(firstError);
  await page.locator('.ticket.selected .again').waitFor();
  await pick('更多操作', main);
  await pick('预览诊断简报');
  assert.match(await dlg.locator('pre').innerText(), /金额字段是元/);
  await page.keyboard.press('Escape');
  await page.keyboard.press('j');
  await assertTitle('Cannot read');
  await page.keyboard.press('k');
  await assertTitle(firstError);
  await page.keyboard.press('/');
  await page.keyboard.type('stock');
  await assertTitle('POST /api/cart/items');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: '筛选', exact: true }).click();
  await pick('资源异常', page.locator('.filter-panel'));
  await pick('查看 1 条');
  await assertTitle('old.webp');
  await pick('清除筛选');
  await page.keyboard.press('Control+k');
  await dlg.getByLabel('快速查找').fill('reviews');
  await page.keyboard.press('Enter');
  await assertTitle('reviews');
  await pick('更多操作');
  await pick('忽略同类问题');
  await main.locator('.status.muted').waitFor();
  await pick('重新打开');
  await main.locator('.status.open').waitFor();
  console.log('PASS listing + locating + history + demo fix + recurrence + shortcuts + filters + ignore');
  await pick('接入管理');
  await pick('接入新项目', dlg);
  await dlg.locator('input').first().fill(real);
  await dlg.locator('input').last().fill('组件排查');
  await pick('建立索引', dlg);
  await page.locator('.project strong').getByText('组件排查', { exact: true }).waitFor();
  await pick('问题收件箱');
  await page.locator('.blank-main').waitFor();
  assert.equal(await page.locator('.ticket').count(), 0);
  await pick('录入问题', page.locator('header'));
  const errorText = "TypeError: Cannot read properties of undefined (reading 'title')";
  await dlg.locator('textarea').fill(errorText + '\n    at Page (http://localhost:5173/Page.tsx?t=123:2:19)');
  await dlg.locator('input[type=url]').fill('http://localhost:5173/page?auth=private');
  await pick('定位问题', dlg);
  await main.locator('.highlight').filter({ hasText: 'return <p>' }).waitFor();
  assert.equal(await main.locator('.editor .line-no').count(), 4);
  await pick('查看 Git 对比');
  await dlg.getByText(/尚未加入 Git|没有可读取的 Git 工作区/).waitFor();
  await pick('关闭', dlg);
  await pick('添加规则', main);
  await dlg.locator('input[name=name]').fill('页面空数据');
  await dlg.locator('textarea[name=hint]').fill('先渲染空态，再请求详情。');
  await dlg.locator('[name=level]').selectOption('P0');
  await pick('保存规则', dlg);
  await dlg.locator('.rule-card').first().waitFor();
  await pick('关闭', dlg);
  await main.getByText('先渲染空态，再请求详情。').waitFor();
  await pick('定位规则');
  await pick('停用', dlg);
  await btn('启用', dlg).waitFor();
  await pick('关闭', dlg);
  await main.getByText('访问了尚不存在的值').waitFor();
  await page.keyboard.press('n');
  await pick('手动反馈', dlg);
  await dlg.locator('textarea').fill('长反馈' + 'very-long-word'.repeat(51));
  await dlg.locator('input').first().fill('预期正常换行');
  await pick('定位问题', dlg);
  await assertTitle('长反馈');
  await pick('浅色模式');
  for (const width of [1440, 1280, 1060, 1024, 820, 768, 760, 430, 390, 360, 320]) {
    await page.setViewportSize({ width, height: 844 });
    if (width <= 760 && !(await main.isVisible())) await page.locator('.ticket').first().click();
    await assertSize();
  }
  await pick('返回列表');
  await page.locator('.ticket').first().click();
  await main.locator('.highlight').waitFor();
  await tab('现场回放');
  await assertSize();
  await tab('复测验证');
  await assertSize();
  await pick('开始验证', main);
  await main.getByPlaceholder('例如：', { exact: false }).fill('空数据时页面正常展示');
  await pick('确认解决', main);
  await main.locator('.status.resolved').waitFor();
  await pick('返回列表');
  await pick('切换导航');
  await page.locator('.project').click();
  await dlg.getByRole('option').filter({ hasText: '星野商城' }).click();
  await pick('切换导航');
  await pick('问题收件箱');
  await page.locator('.ticket').first().click();
  await assertTitle(firstError);
  await shot('04-mobile');
  await page.goto(startURL);
  await assertTitle(firstError);
  assert.deepEqual(errors, []);
  assert.deepEqual(failures, []);
  console.log(
    'PASS isolated project + paste + custom rules + manual cases + mobile + light + layout + deep links',
  );
} catch (err) {
  const p = browser?.contexts()[0]?.pages()[0];
  if (p) {
    await p.screenshot({ path: join(dir, 'fault.png') });
    console.log('Current URL:', p.url(), (await p.locator('body').innerText()).slice(-1100));
  }
  throw err;
} finally {
  await browser?.close();
  await service.stop();
}
