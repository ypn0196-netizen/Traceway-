import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { Traceway } from '../dist/core.mjs';
const docs = process.argv.includes('--docs');
await mkdir('.run', { recursive: true });
const dir = await mkdtemp(resolve('.run/discovery-'));
const service = await new Traceway({ port: 0, home: dir }).start();
let browser, page;
const script =
  '用户：场景：在手机上重新支付订单的买家。\n痛点：支付失败后，系统会清空刚填好的信息。\n目标：保留已填的收货信息\n显示支付状态，允许用户在失败后重试\n验收：失败返回时，地址和商品仍与原订单一致。\n同一订单重试成功后，账单只有一笔扣款。\n限制：本次不改变支付 API 的格式。\n助手：结论：需要分别检查失败和重试成功的场景。\n用户：希望客服也能看懂失败原因，后续另开讨论。';
try {
  browser = await chromium.launch({ channel: process.env.TRACEWAY_BROWSER || 'chrome', headless: true });
  page = await browser.newPage({
    viewport: { width: 1500, height: 960 },
    locale: 'zh-CN',
    reducedMotion: 'reduce',
    deviceScaleFactor: docs ? 1.35 : 1,
  });
  page.setDefaultTimeout(6000);
  const err = [],
    bad = [];
  page.on('pageerror', (e) => err.push(e.message));
  page.on('response', (r) => {
    if (r.status() >= 400) bad.push([r.url(), r.status()]);
  });
  const btn = (name, scope = page) => scope.getByRole('button', { name, exact: true }).first();
  const click = (name, scope) => btn(name, scope).click();
  const dlg = page.locator('dialog[open]');
  const shot = async (name, as) => {
    await page.screenshot({ path: join(dir, name + '.png') });
    if (docs && as) await page.screenshot({ path: join('docs', as + '.png') });
  };
  const sizes = async (name) => {
    for (const width of [320, 390, 760, 820, 1051, 1250, 1500]) {
      await page.setViewportSize({ width, height: width === 1500 ? 960 : 810 });
      const overflow = await page.evaluate(() =>
        [
          ...document.querySelectorAll(
            'body,.shell,.library-room,.lib-detail,.spec-room,.spec-toolbar,.spec-body,.lib-sheet,.spec-inner,.doc-actions,.tool-desk,.tool-options,.toolbox,dialog[open],.text-editors,.desk-head',
          ),
        ]
          .filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth + 2)
          .map((el) => [el.className, el.scrollWidth, el.clientWidth]),
      );
      assert.deepEqual(overflow, [], name + ' ' + width + JSON.stringify(overflow));
      if (width === 390) await shot(name + '-mobile');
    }
  };
  console.log('Discovery screenshots', dir);
  await page.goto(service.url);
  await click('会话整理');
  await click('导入讨论');
  await dlg.locator('input[name=title]').fill('订单支付重试体验');
  await dlg.locator('textarea').fill(script);
  await click('导入会话', dlg);
  await page.locator('.message-item').first().waitFor();
  await click('整理会话');
  await dlg.locator('input[name=group]').fill('下单与支付');
  await dlg.locator('[name=tags]').fill('移动端，支付，体验');
  await click('保存整理', dlg);
  await page.locator('.thread-tags').filter({ hasText: '移动端' }).waitFor();
  await click('置顶会话');
  await btn('取消置顶').waitFor();
  await page.getByLabel('搜索会话').fill('客服');
  await page.locator('.thread-row').waitFor();
  await page.getByLabel('搜索会话').clear();
  await page.locator('.message-item').first().locator('input').check();
  await page.locator('.toast').waitFor({ state: 'hidden' });
  await shot('thread', '会话整理');
  await sizes('thread');
  await click('转为需求 1');
  await page.locator('.spec-body').waitFor();
  await page.locator('.spec-inner h1').filter({ hasText: '订单支付重试体验' }).waitFor();
  assert.doesNotMatch(await page.locator('.spec-inner').innerText(), /客服/);
  assert.match(await page.locator('.spec-inner').innerText(), /系统之间传递/);
  await shot('plain', '需求工坊');
  await sizes('plain');
  await click('需求文档');
  assert.match(await page.locator('.spec-inner').innerText(), /API 的格式/);
  await click('任务拆分 2');
  assert.equal(await page.locator('.slice').count(), 2);
  await click('讨论来源');
  assert.equal(await page.locator('.spec-source .memo').count(), 1);
  await click('编辑文档');
  await dlg.locator('input[name=title]').fill('订单支付结果与重试');
  await click('保存新版本', dlg);
  await page.locator('.spec-inner h1').filter({ hasText: '订单支付结果与重试' }).waitFor();
  await click('历史版本');
  await dlg.locator('summary').click();
  await click('恢复为新版本', dlg);
  await page.locator('.spec-inner h1').filter({ hasText: '订单支付重试体验' }).waitFor();
  await click('需求文档');
  const [file] = await Promise.all([page.waitForEvent('download'), click('导出需求')]);
  const text = await readFile(await file.path(), 'utf8');
  assert.match(text, /讨论来源/);
  assert.doesNotMatch(text, /客服/);
  const [htmlFile] = await Promise.all([page.waitForEvent('download'), click('导出评审页')]);
  const html = await readFile(await htmlFile.path(), 'utf8');
  if (docs) {
    await writeFile('docs/样例-订单支付需求.md', text);
    await writeFile('docs/样例-离线评审.html', html);
  }
  assert.doesNotMatch(html, /讨论来源|客服|<script/);
  const review = await browser.newPage({ viewport: { width: 1080, height: 960 } });
  await review.setContent(html);
  assert.equal(await review.locator('input[type=checkbox]').count(), 2);
  await review.locator('input').first().check();
  await review.screenshot({ path: join(dir, 'review.png'), fullPage: true });
  if (docs) await review.screenshot({ path: 'docs/评审页.png', fullPage: true });
  await review.close();
  await click('确认需求');
  await click('确认此版本', dlg);
  await click('批量创建任务');
  await click('创建 2 个任务', dlg);
  await btn('已全部建立').waitFor();
  assert.equal(await page.locator('.slice').count(), 2);
  await page.locator('.toast').waitFor({ state: 'hidden' });
  await shot('split', '任务拆分');
  await page.keyboard.press('Control+k');
  await dlg.getByLabel('快速查找').fill('#REQ-001');
  assert.match(await dlg.locator('[role=option]').first().innerText(), /订单支付重试体验/);
  await page.keyboard.press('Escape');
  await click('新建任务', page.locator('header'));
  await dlg.locator('.intent textarea').first().fill('核对收货信息的保留条件。');
  await click('引用已确认记录', dlg);
  await dlg.locator('.attach-picker button').filter({ hasText: 'REQ-001' }).click();
  await dlg.locator('.packet-block').filter({ hasText: '已确认的项目记录' }).waitFor();
  await click('预览指令', dlg);
  await dlg.locator('pre').filter({ hasText: '同一订单重试成功后' }).waitFor();
  await click('关闭', dlg);
  await click('打开 AI-001');
  await page.locator('.work-content').waitFor();
  assert.match(await page.locator('.work-content').innerText(), /REQ-001/);
  await click('AI 工作台');
  await page.getByLabel('向 AI 描述目标').fill('用户想在订单列表看到配送进度');
  await click('先聊需求');
  await click('进入需求工坊', dlg);
  await page.locator('.spec-inner h1').filter({ hasText: '配送进度' }).waitFor();
  await page.getByLabel('讨论内容').fill('经常查看发货情况的买家。');
  await click('记录回答');
  await page.locator('.talk-main .message-item.user').first().waitFor();
  await click('生成本地草稿');
  await click('生成新版本', dlg);
  await page.locator('.spec-body').getByText('经常查看发货情况的买家。', { exact: true }).waitFor();
  await click('开发工具箱');
  await click('JSON 差异');
  await click('填入示例');
  await page.locator('.desk-results pre').filter({ hasText: '$.price.amount' }).waitFor();
  await page.locator('.toast').waitFor({ state: 'hidden' });
  await shot('tools', '开发工具箱');
  await sizes('tools');
  await click('交给 AI');
  assert.match(await dlg.locator('textarea').first().inputValue(), /price\.amount/);
  await click('关闭', dlg);
  await click('Base64');
  await page.getByLabel('工具输入').fill('中文示例');
  await page.locator('.desk-results pre').filter({ hasText: '5Lit' }).waitFor();
  await click('反向');
  await page.locator('.desk-results pre').filter({ hasText: '中文示例' }).waitFor();
  await click('日志脱敏');
  await click('填入示例');
  await btn('导入诊断').click();
  await page.locator('.inspector h1').waitFor();
  assert.deepEqual(err, []);
  assert.deepEqual(bad, []);
  console.log(
    'PASS chat import, organization, selected source, plain language, version restore, doc download, tasks, workshop and toolbox → AI',
  );
} catch (e) {
  if (page) {
    await page.screenshot({ path: join(dir, 'fault.png') });
    console.log(page.url(), (await page.locator('body').innerText()).slice(-1150));
  }
  throw e;
} finally {
  await browser?.close();
  await service.stop();
}
