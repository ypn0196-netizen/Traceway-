import assert from 'node:assert/strict';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { Traceway } from '../dist/core.mjs';
const docs = process.argv.includes('--docs');
await mkdir('.run', { recursive: true });
const dir = await mkdtemp(resolve('.run/ai-ui-'));
const server = await new Traceway({ home: dir, port: 0 }).start();
let browser, page;
try {
  browser = await chromium.launch({ channel: process.env.TRACEWAY_BROWSER || 'chrome', headless: true });
  const context = await browser.newContext({
    viewport: { width: 1500, height: 980 },
    locale: 'zh-CN',
    reducedMotion: 'reduce',
    deviceScaleFactor: docs ? 1.4 : 1,
    permissions: ['clipboard-read', 'clipboard-write'],
  });
  page = await context.newPage();
  page.setDefaultTimeout(6500);
  const errors = [],
    bad = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('response', (r) => {
    if (r.status() >= 400) bad.push(r.status() + ' ' + r.url());
  });
  const btn = (name, scope = page) => scope.getByRole('button', { name, exact: true }).first();
  const click = (name, scope) => btn(name, scope).click();
  const dlg = page.locator('dialog[open]');
  const shot = async (name, saveAs) => {
    await page.screenshot({ path: join(dir, name + '.png') });
    if (docs && saveAs) await page.screenshot({ path: join('docs', saveAs + '.png') });
  };
  const sizeCheck = async () => {
    const overflow = await page.evaluate(() =>
      [
        ...document.querySelectorAll(
          'html,body,main,.shell,.topbar,.goal-box,.home-core,.home-section,.home-tools,.compose-dialog,.compose-grid,.packet,.intent,.work-content,.arch-page,.arch-work,.arch-inspect,.work-details,.agent-flow,.job-body,dialog[open],.compose-footer',
        ),
      ]
        .filter((e) => e.clientWidth && e.scrollWidth > e.clientWidth + 2)
        .map((e) => [e.className, e.clientWidth, e.scrollWidth]),
    );
    assert.deepEqual(overflow, []);
  };
  const sizes = async (name) => {
    for (const width of [390, 320, 760, 820, 1100, 1500]) {
      await page.setViewportSize({ width, height: width === 1500 ? 980 : 825 });
      await sizeCheck();
      if (width === 390) await shot(name + '-mobile');
    }
  };
  console.log('AI screenshots', dir);
  await page.goto(server.url);
  await page.locator('.ai-home').waitFor();
  await page.getByText('3 条启用', { exact: false }).waitFor();
  await shot('home', 'AI工作台');
  await sizes('home');
  await page.getByRole('navigation', { name: 'AI 工作区' }).getByRole('button', { name: '项目架构' }).click();
  await page.locator('.arch-node').first().waitFor();
  assert.ok((await page.locator('.arch-node').count()) >= 9);
  assert.ok((await page.locator('.wires g').count()) >= 6);
  await shot('architecture', '项目架构');
  await sizes('architecture');
  await page.getByLabel('搜索项目架构').fill('payment.mjs');
  await page.locator('.loc-results button').first().click();
  await page.locator('.arch-inspect h3').getByText('payment.mjs').waitFor();
  await click('让 AI 分析');
  await dlg.locator('.packet-meta').waitFor();
  assert.match(await dlg.locator('textarea').first().inputValue(), /payment\.mjs/);
  await click('关闭', dlg);
  await click('AI 工作台');
  await page.locator('.home-row').first().locator('.attach-btn').click();
  await page.getByLabel('向 AI 描述目标').fill('修复支付金额校验，保留用户输入，并确认重试时的实际金额。');
  await click('多 Agent 协作');
  await click('准备上下文');
  await dlg.locator('.packet-meta').waitFor();
  await dlg.locator('textarea').nth(1).fill('支付成功，实收 12850 分。异常输入有明确反馈。');
  await dlg.getByText('验证金额边界', { exact: true }).waitFor();
  await page.waitForFunction(() => !document.querySelector('.compose-footer .buttons .primary')?.disabled);
  await shot('packet', '任务上下文');
  await sizes('packet');
  await click('预览指令', dlg);
  await dlg.getByLabel('预览角色').selectOption('2');
  await dlg.locator('pre').filter({ hasText: '保留用户输入' }).waitFor();
  assert.doesNotMatch(await dlg.locator('pre').innerText(), /验证金额边界/);
  await dlg.getByLabel('预览角色').selectOption('4');
  assert.match(await dlg.locator('pre').innerText(), /验证金额边界/);
  await click('调整范围', dlg);
  await click('创建协作任务', dlg);
  await page.locator('.agent-card').first().waitFor();
  assert.equal(await page.locator('.agent-card.ready').count(), 2);
  assert.equal(await page.locator('.agent-card.waiting').count(), 3);
  await page.locator('.toast').waitFor({ state: 'hidden' });
  await shot('tasks', '协作任务');
  await sizes('tasks');
  await click('核对实际改动');
  await page.locator('.actual-check summary').filter({ hasText: '0 个文件有变化' }).waitFor();
  await page.getByLabel('留言给').selectOption('implement');
  await page.getByLabel('协作留言').fill('别忘了保留收货地址。');
  await click('留言');
  await page.locator('.history-list').getByText('别忘了保留收货地址。', { exact: true }).waitFor();
  const choose = async (label) => page.locator('.agent-card').filter({ hasText: label }).click();
  const claim = async (label) => {
    await choose(label);
    await click('领取并复制');
    await click('领取并复制指令', dlg);
    await btn('回填交付').waitFor();
    return page.evaluate(() => navigator.clipboard.readText());
  };
  const submit = async (summary, outcome = 'done') => {
    await click('回填交付');
    await dlg.locator('select').selectOption(outcome);
    await dlg.locator('textarea').first().fill(summary);
    if (outcome === 'blocked') await dlg.locator('input').fill('采用哪个金额单位？');
    await click('确认回填交付', dlg);
    await dlg.waitFor({ state: 'hidden' });
    await page.locator('.delivery-result').filter({ hasText: summary }).waitFor();
  };
  await claim('复现与定位');
  await submit('复现 422，检查传入的单位。');
  await claim('架构与影响');
  await submit('需要确认接口约定。', 'blocked');
  await click('重试分工');
  await dlg.locator('textarea').fill('统一传分。');
  await click('确认重试分工', dlg);
  const p = await claim('架构与影响');
  assert.match(p, /统一传分/);
  await submit('订单金额需转为整数分。');
  const fix = await claim('修复实现');
  assert.match(fix, /别忘了保留收货地址/);
  assert.match(fix, /复现 422/);
  assert.match(fix, /订单金额需转为整数分/);
  await submit('本地演练手工回填，示例改动已准备。');
  await claim('独立审查');
  await submit('演练测试：没有其他消费者。');
  await claim('回归验证');
  await submit('演练测试：核对所有边界。');
  await click('验收任务');
  await dlg.locator('textarea').fill('人工核对例子通过');
  await click('确认验收任务', dlg);
  await page.locator('.work-content .work-state.accepted').waitFor();
  await click('Agent 规则');
  await click('新增约定', dlg);
  await dlg.locator('input').first().fill('设计约束');
  await dlg.locator('textarea').fill('使用现有的表单组件。');
  await dlg.getByText('修复实现', { exact: true }).click();
  await click('保存约定', dlg);
  await dlg.getByText('设计约束', { exact: true }).waitFor();
  await click('关闭', dlg);
  await click('连接 AI 工具');
  await dlg.locator('pre').filter({ hasText: 'mcp.mjs' }).waitFor();
  await click('Codex TOML', dlg);
  assert.match(await dlg.locator('pre').innerText(), /mcp_servers\.traceway/);
  await click('关闭', dlg);
  assert.deepEqual(errors, []);
  assert.deepEqual(bad, []);
  console.log(
    'PASS AI home, architecture, prompt assembly, per-role guidance, task claim, blocked retry, hand-off, human acceptance, MCP settings',
  );
} catch (e) {
  if (page) {
    await page.screenshot({ path: join(dir, 'fault.png') });
    console.log(page.url(), (await page.locator('body').innerText()).slice(-1250));
  }
  throw e;
} finally {
  await browser?.close();
  await server.stop();
}
