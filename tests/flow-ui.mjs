// Run from the project with: node tests/flow-ui.mjs
// Only the editor is bundled in memory. The fixture does not start DSH or load a model.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';

const project = fileURLToPath(new URL('../', import.meta.url));
const source = `
  import * as React from 'react';
  import { createRoot } from 'react-dom/client';
  import { FlowEditor } from './src/client/flow-editor';
  import { flowStyles } from './src/client/flow-styles';
  import { canvasStyles } from './src/client/styles';
  import { defaultFlow, validateFlow } from './src/shared/flow';

  const models = [
    { id: 'fixture/reasoning', label: 'Fixture Provider / Traceway Reasoning' },
    { id: 'fixture/chat', label: 'Fixture Provider / Traceway Chat' },
  ];
  const selections = [{ key: 'editor', model: models[0].id, label: models[0].label, reason: '根据节点任务自动分配' }];
  const outcome = '实际交付了一份完整指南，包含退回路径及验收说明。';
  const artifact = 'deliverables/117-retry-and-verification-workflow-with-extended-file-name.md';

  function Fixture() {
    const [flow, updateFlow] = React.useState(() => defaultFlow('writing', '起草重试指南', '核对事实'));
    const [width, setWidth] = React.useState(615);
    const [run, setRun] = React.useState('draft');
    const running = run !== 'draft';
    const complete = run === 'done';
    const actors = running ? [
      { key: 'editor', name: '内容策划', state: complete ? 'done' : 'busy', label: complete ? '已完成' : '执行中',
        duty: '策划内容', detail: complete ? outcome : '正在整理交付内容', model: models[1].id,
        files: complete ? [artifact] : [], elapsed: complete ? 1250 : undefined },
      { key: 'researcher', name: '依据核对', state: 'waiting', label: '等待上一步交付结果后启动', duty: '核实依据' },
    ] : [];
    window.fixture = { flow: () => validateFlow(flow), updateFlow, setWidth, setRun };
    return <main className="tc-native" style={{ width, maxWidth: '100%', height: 'min(680px, 100dvh)', overflow: 'auto' }}>
      <style>{canvasStyles + flowStyles}</style>
      <FlowEditor flow={flow} onChange={running ? undefined : updateFlow} models={models} selections={selections}
        actors={actors} runState={running ? 'busy' : undefined} compact={width < 340}/>
    </main>;
  }
  createRoot(document.querySelector('#fixture')).render(<Fixture/>);
`;

const [compiled, xyStyles] = await Promise.all([
  build({
    absWorkingDir: project,
    stdin: { contents: source, loader: 'tsx', resolveDir: project },
    platform: 'browser',
    format: 'esm',
    target: 'chrome131',
    bundle: true,
    write: false,
  }),
  readFile(new URL('../node_modules/@xyflow/react/dist/style.css', import.meta.url), 'utf8'),
]);
const server = createServer((req, res) => {
  if (req.url === '/fixture.js') {
    res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' });
    res.end(compiled.outputFiles[0].contents);
  } else if (req.url === '/') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><meta charset="utf-8"><style>body{margin:0}@scope (.tc-native){${xyStyles}}</style>
      <div id="fixture"></div><script type="module" src="/fixture.js"></script>`);
  } else {
    res.writeHead(404).end();
  }
});
await new Promise((resolve, reject) => {
  server.once('error', reject);
  server.listen(0, '127.0.0.1', resolve);
});

function center({ x, y, width, height }) {
  return { x: x + width / 2, y: y + height / 2 };
}

async function tabTo(page, locator, limit = 12) {
  for (let i = 0; i < limit; i++) {
    await page.keyboard.press('Tab');
    if (await locator.evaluate((element) => document.activeElement === element)) return;
  }
  assert.fail(`Could not focus ${locator} with Tab`);
}

async function assertAllNodesFit(page) {
  await page.waitForFunction(() => {
    const stage = document.querySelector('[data-flow-stage]').getBoundingClientRect();
    const cards = [...document.querySelectorAll('[data-flow-node]')];
    return (
      cards.length > 0 &&
      cards.every((node) => {
        const { left, right, top, bottom } = node.getBoundingClientRect();
        return left >= stage.left && right <= stage.right && top >= stage.top && bottom <= stage.bottom;
      })
    );
  });
}

let browser;
try {
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage({ viewport: { width: 900, height: 800 } });
  page.setDefaultTimeout(6500);
  const browserErrors = [];
  page.on('pageerror', (error) => browserErrors.push(error.message));
  await page.goto(`http://127.0.0.1:${server.address().port}`);

  const card = (key) => page.locator(`[data-flow-node="${key}"]`);
  const graphNode = (key) => page.locator(`.react-flow__node[data-id="${key}"]`);
  const inspector = (key) => page.locator(`[data-flow-inspector="${key}"]`);
  const picker = page.getByRole('combobox', { name: '定位节点' });
  const edge = (from, to) => page.locator(`[data-flow-edge="${from}-${to}"]`);
  const closeDetails = () => page.getByRole('button', { name: '关闭节点详情' }).click();
  const nodeState = (key) =>
    page.evaluate((key) => window.fixture.flow().nodes.find((node) => node.key === key), key);
  const hasFocus = (locator) => locator.evaluate((element) => document.activeElement === element);

  await edge('editor', 'author').waitFor();
  assert.equal(await page.locator('[data-flow-node]').count(), 5);
  assert.equal(await page.locator('[data-flow-edge]').count(), 7);
  await assertAllNodesFit(page);
  const editorModel = card('editor').locator('[data-flow-model-label]');
  assert.equal(await editorModel.innerText(), 'Traceway Reasoning');
  assert.equal(await editorModel.getAttribute('title'), 'Fixture Provider / Traceway Reasoning');

  // Enter opens the graph inspector. Tab and Space can create and remove a dependency.
  await graphNode('researcher').focus();
  await page.keyboard.press('Enter');
  assert.ok(await hasFocus(inspector('researcher')));
  const prerequisite = inspector('researcher').locator('[data-flow-prerequisite="editor"]');
  await tabTo(page, prerequisite);
  await page.keyboard.press('Space');
  await edge('editor', 'researcher').waitFor();
  assert.deepEqual((await nodeState('researcher')).needs, ['editor']);
  await picker.selectOption('editor');
  assert.equal(await inspector('editor').locator('[data-flow-prerequisite="researcher"]').isDisabled(), true);
  const model = page.getByRole('combobox', { name: '节点模型' });
  assert.equal(
    await model.locator('option[value="fixture/chat"]').innerText(),
    'Fixture Provider / Traceway Chat',
  );
  await model.selectOption('fixture/chat');
  assert.equal((await nodeState('editor')).model, 'fixture/chat');
  assert.equal(await editorModel.innerText(), 'Traceway Chat');
  await page.locator('[data-flow-name]').fill('验证节点标题');
  await page.locator('[data-flow-task]').fill('隔离验收任务');
  assert.equal((await nodeState('editor')).goal, '隔离验收任务');
  await closeDetails();
  await picker.selectOption('researcher');
  await tabTo(page, prerequisite);
  await page.keyboard.press('Space');
  await edge('editor', 'researcher').waitFor({ state: 'detached' });
  await page.keyboard.press('Escape');
  await inspector('researcher').waitFor({ state: 'detached' });
  await assertAllNodesFit(page);

  // Native pointer connection, then keyboard selection of the edge and disconnection in its inspector.
  const sourcePort = center(await card('editor').locator('.react-flow__handle-bottom').boundingBox());
  const targetPort = center(await card('researcher').locator('.react-flow__handle-top').boundingBox());
  await page.mouse.move(sourcePort.x, sourcePort.y);
  await page.mouse.down();
  await page.mouse.move(targetPort.x, targetPort.y, { steps: 16 });
  await page.mouse.up();
  const connection = edge('editor', 'researcher');
  await connection.waitFor();
  await connection.focus();
  await page.keyboard.press('Enter');
  const edgeDetails = page.getByRole('complementary', { name: '连线详情' });
  assert.ok(await hasFocus(edgeDetails));
  await page.getByRole('button', { name: '断开连线' }).click();
  await connection.waitFor({ state: 'detached' });
  await edgeDetails.waitFor({ state: 'detached' });
  await assertAllNodesFit(page);

  const start = center(await card('editor').boundingBox());
  const before = (await nodeState('editor')).position;
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + 42, start.y + 25, { steps: 10 });
  await page.mouse.up();
  const after = (await nodeState('editor')).position;
  assert.ok(after.x > before.x && after.y > before.y);
  await card('researcher').click();
  await assertAllNodesFit(page);
  assert.deepEqual((await nodeState('editor')).position, after);
  await closeDetails();

  const add = page.getByRole('button', { name: '添加节点' });
  await add.click();
  await page.locator('[data-flow-add-template="custom"]').click();
  await inspector('custom').waitFor();
  const withCustom = await page.evaluate(() => window.fixture.flow());
  await page.evaluate(
    (flow) => window.fixture.updateFlow({ ...flow, nodes: flow.nodes.filter((node) => node.key !== 'custom') }),
    withCustom,
  );
  await inspector('custom').waitFor({ state: 'detached' });
  await page.evaluate((flow) => window.fixture.updateFlow(flow), withCustom);
  await card('custom').waitFor();
  assert.equal(await inspector('custom').count(), 0, 'Restoring a removed node must not reopen its inspector');
  await picker.selectOption('custom');
  await page.getByRole('button', { name: '删除节点' }).click();
  await card('custom').waitFor({ state: 'detached' });
  await inspector('custom').waitFor({ state: 'detached' });

  // Test a panel below the host's usual sidebar width, within a scroll container.
  await page.setViewportSize({ width: 320, height: 450 });
  await page.evaluate(() => window.fixture.setWidth(208));
  const stage = page.locator('[data-flow-stage]');
  await assertAllNodesFit(page);
  assert.ok((await stage.boundingBox()).width < 210);
  await add.click();
  const menu = page.getByRole('group', { name: '选择节点类型' });
  const menuRect = await menu.boundingBox();
  assert.ok(menuRect.x >= 0 && menuRect.x + menuRect.width <= 208);
  await page.keyboard.press('Escape');
  await menu.waitFor({ state: 'detached' });
  await picker.selectOption('researcher');
  assert.ok(await hasFocus(inspector('researcher')));
  await tabTo(page, prerequisite);
  await page.keyboard.press('Space');
  assert.deepEqual((await nodeState('researcher')).needs, ['editor']);

  await page.evaluate(() => window.fixture.setRun('busy'));
  await page.locator('[data-flow-editor][data-readonly="true"]').waitFor();
  assert.match(
    await inspector('researcher').locator('[data-flow-waiting]').innerText(),
    /等待 验证节点标题 交付/,
  );
  const status = inspector('researcher').locator('.tw-flow-inspector-status .tw-flow-state');
  assert.equal(await status.innerText(), '等待上一步交付结果后启动');
  assert.equal(await page.getByRole('combobox', { name: '节点模型' }).count(), 0);
  await picker.selectOption('editor');
  await page.evaluate(() => window.fixture.setRun('done'));
  const result = inspector('editor').locator('[data-flow-result]');
  await result.getByText(/实际交付了一份完整指南/).waitFor();
  assert.match(await result.innerText(), /extended-file-name\.md/);
  assert.ok(await result.evaluate((element) => element.scrollWidth <= element.clientWidth + 1));
  assert.equal(await inspector('editor').count(), 1, 'Progress updates must preserve the selected node');
  assert.deepEqual(browserErrors, []);
  console.log('Flow UI passed in Chrome at 615 px and 208 px.');
} finally {
  await browser?.close();
  await new Promise((resolve) => server.close(resolve));
}
