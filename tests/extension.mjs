import { strict as assert } from 'node:assert';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { chromium } from 'playwright-core';
import { Traceway } from '../dist/core.mjs';

await mkdir('.run', { recursive: true });
const dir = await mkdtemp(resolve('.run/extension-'));
const project = join(dir, 'test-app');
await mkdir(project);
const script = `
const button = document.getElementById('pay');
button.onclick = async () => {
  const response = await fetch('/api/pay/12?token=not-saved', {
    method: 'POST',
    body: JSON.stringify({ amount: 22.5, password: 'never-record', token: 'never-record', marker: 'never-body' }),
  });
  const data = await response.json();
  document.getElementById('log').textContent = data.code;
};
document.getElementById('oops').onclick = () => { throw Error('cart is empty'); };
document.getElementById('xhr').onclick = () => {
  const req = new XMLHttpRequest();
  req.open('GET', '/api/stock');
  req.onload = () => document.getElementById('log').textContent = req.responseText;
  req.send();
};`;
await writeFile(join(project, 'checkout.js'), script);
await writeFile(
  join(project, 'service.js'),
  "app.post('/api/pay/:id', run);\nfunction run() {\n  return { code: 'INVALID_MONEY' };\n}\n",
);
let fixed = false;
const app = createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  if (url.pathname === '/checkout.js') {
    res.setHeader('Content-Type', 'text/javascript');
    res.end(script);
    return;
  }
  if (url.pathname === '/shop') {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end(
      '<!doctype html><html><button id="pay" data-source-loc="checkout.js:4:9">确认支付</button><button id="oops">JS 报错</button><button id="xhr">查询库存</button><p id="log">等待</p><script src="/checkout.js"></script></html>',
    );
    return;
  }
  if (url.pathname === '/api/pay/12') {
    res.statusCode = fixed ? 200 : 422;
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('X-Request-ID', 'local-request-12');
    res.end(
      JSON.stringify({
        code: fixed ? 'OK' : 'INVALID_MONEY',
        detail: '请输入整数',
        debug: 'never-debug',
        password: 'never-password',
      }),
    );
    return;
  }
  if (url.pathname === '/api/stock') {
    res.statusCode = 503;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ code: 'STOCK_UNAVAILABLE' }));
    return;
  }
  res.writeHead(204).end();
});
await new Promise((resolve) => app.listen(0, '127.0.0.1', resolve));
const site = 'http://127.0.0.1:' + app.address().port;
const service = await new Traceway({ root: project, home: join(dir, 'data'), port: 0 }).start();
const book = await service.book(service.defaultProject);
const ext = resolve('dist/extension');
const errors = [];
let browser;
const eventually = async (fn, label) => {
  for (let i = 0; i < 90; i++) {
    if (await fn()) return;
    await new Promise((resolve) => setTimeout(resolve, 90));
  }
  throw Error(label + ' · observed ' + JSON.stringify(book.list()));
};
try {
  browser = await chromium.launchPersistentContext('', {
    channel: process.env.TRACEWAY_EXT_BROWSER || 'msedge',
    headless: true,
    viewport: { width: 940, height: 730 },
    args: ['--disable-extensions-except=' + ext, '--load-extension=' + ext],
  });
  browser.setDefaultTimeout(9000);
  const worker = browser.serviceWorkers()[0] || (await browser.waitForEvent('serviceworker'));
  const base = worker.url().replace(/background\.js$/, '');
  const page = browser.pages()[0] || (await browser.newPage());
  page.on('pageerror', (error) => {
    if (!error.message.includes('cart is empty')) errors.push(error.message);
  });
  await page.goto(site + '/shop?token=private-page');
  await page.bringToFront();
  await worker.evaluate(
    (port) => chrome.storage.local.set({ settings: { port, project: '', sites: {} } }),
    service.port,
  );
  const popupPage = async () => {
    const wait = browser.waitForEvent('page', { predicate: (p) => p !== page });
    await worker.evaluate((url) => chrome.tabs.create({ url, active: false }), base + 'popup.html');
    const popup = await wait;
    popup.on('pageerror', (err) => errors.push(err.message));
    await popup.waitForLoadState();
    await popup
      .locator('#signal.on')
      .waitFor()
      .catch(async () => {
        throw Error('Extension failed to connect: ' + (await popup.locator('body').innerText()));
      });
    console.log('Popup', await popup.locator('#site').innerText(), await popup.locator('#live').innerText());
    return popup;
  };
  let popup = await popupPage();
  await popup.locator('#toggle').click();
  await eventually(
    async () => (await popup.locator('#live').textContent())?.includes('采集中'),
    'First activation: ' + (await popup.locator('#status').innerText()),
  );
  await eventually(() => book.project.activePages.length, 'Coverage');
  await page.click('#pay');
  await page.getByText('INVALID_MONEY').waitFor();
  await eventually(() => book.list().some((s) => s.status === 422), 'fetch failure');
  const pay = book.list().find((s) => s.status === 422);
  const detail = book.detail(pay.id);
  console.log('Fetch', detail.title, detail.event.frames, detail.locations);
  assert.equal(detail.event.page, site + '/shop');
  assert.equal(detail.event.trace, 'local-request-12');
  assert.deepEqual(detail.event.fields, ['amount', 'marker']);
  assert.match(detail.message, /INVALID_MONEY/);
  assert.doesNotMatch(JSON.stringify(detail), /never-|private-page|not-saved/);
  assert.ok(detail.event.crumbs.some((event) => event.kind === 'click'));
  assert.equal(detail.locations[0]?.file, 'checkout.js');
  assert.equal(detail.locations[detail.startAt].file, 'service.js');
  assert.equal(detail.locations[detail.startAt].line, 3);
  await page.click('#oops');
  await page.click('#xhr');
  await eventually(
    () => book.list().some((s) => s.status === 503) && book.list().some((s) => s.kind === 'exception'),
    'XHR + JS exception',
  );
  await page.reload();
  await page.waitForFunction(() => window.__traceway_active_1 === true);
  await page.click('#pay');
  await eventually(() => book.detail(pay.id).count === 2, 'Reload and deduplication');
  await popup.reload();
  await popup.locator('#recent button').first().waitFor();
  await popup.locator('body').screenshot({ path: join(dir, 'popup.png') });
  console.log('Extension popup capture', join(dir, 'popup.png'));
  await popup.locator('#mark').click();
  await page.locator('traceway-marker').waitFor({ state: 'attached' });
  await page.click('#pay');
  await page.keyboard.type('Button overlaps price');
  await page.keyboard.press('Tab');
  await page.keyboard.type('Keep a gap');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Space');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  const opened = browser.waitForEvent('page', { predicate: (p) => p !== page });
  await page.keyboard.press('Enter');
  await eventually(() => book.list().some((s) => s.kind === 'feedback'), 'Element report');
  const feedback = book.detail(book.list().find((s) => s.kind === 'feedback').id);
  assert.equal(feedback.event.message, 'Button overlaps price');
  assert.equal(feedback.event.expected, 'Keep a gap');
  assert.equal(feedback.locations[0]?.line, 4);
  assert.match(feedback.event.layout, /CSS px/);
  assert.equal(feedback.related[0]?.id, pay.id);
  const handoff = await opened;
  await handoff.locator('dialog.compose-dialog[open]').waitFor();
  await handoff.locator('.packet-meta').filter({ hasText: '2 个问题' }).waitFor();
  assert.equal(await handoff.locator('.intent textarea').first().inputValue(), 'Button overlaps price');
  assert.equal(await handoff.locator('.intent textarea').nth(1).inputValue(), 'Keep a gap');
  await handoff.close();
  await page.bringToFront();
  assert.equal(book.detail(pay.id).count, 2, 'Picking an element must not submit it');
  await page.locator('traceway-marker').waitFor({ state: 'detached' });
  fixed = true;
  book.act(pay.id, { type: 'state', state: 'checking' });
  await page.click('#pay');
  await page.getByText('OK', { exact: true }).waitFor();
  await eventually(() => book.detail(pay.id).check?.outcome === 'passed', 'Successful retest');
  assert.equal(book.detail(pay.id).state, 'checking');
  book.act(pay.id, { type: 'state', state: 'resolved' });
  fixed = false;
  await page.click('#pay');
  await eventually(() => book.detail(pay.id).regression, 'Regression');
  popup = await popupPage();
  await popup.locator('#toggle').click();
  await eventually(
    async () => !(await page.evaluate(() => window.__traceway_active_1)),
    'stop first-party probe',
  );
  const count = book.detail(pay.id).count;
  await page.reload();
  await page.click('#pay');
  await page.getByText('INVALID_MONEY').waitFor();
  assert.equal(await page.evaluate(() => window.__traceway_active_1), undefined);
  assert.equal(book.detail(pay.id).count, count);
  assert.deepEqual(errors, []);
  console.log(
    'PASS actual MV3: site opt-in, fetch, XHR, JS, source, mark, reload, verification, regression, opt-out.',
  );
} finally {
  await browser?.close();
  await service.stop();
  await new Promise((resolve) => app.close(resolve));
}
