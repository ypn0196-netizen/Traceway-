import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile, readFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { CaseBook } from '../src/server/cases';
import { parseEvent, parseRule } from '../src/server/input';
import { glob, signature, matches } from '../src/server/finding';
import { address, scrub, errorText } from '../src/shared/privacy';
import { stackFrames } from '../src/shared/stack';

async function fixture(t: TestContext) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'traceway-case-'));
  const root = path.join(dir, 'project');
  await mkdir(root);
  let time = Date.now();
  const open = () =>
    new CaseBook(
      { id: 'sample', title: '商城', root, demo: false },
      dir,
      () => {},
      () => ++time,
    );
  const book = open();
  t.after(async () => {
    book.flush();
    await rm(dir, { recursive: true, force: true });
  });
  return { book, open, root, dir };
}
function network(values: Record<string, unknown> = {}) {
  return {
    kind: 'request',
    page: 'http://localhost:3000/cart?user=aaa',
    url: 'http://localhost:3000/orders/13/pay?auth=private',
    method: 'POST',
    status: 422,
    message: 'AMOUNT_INVALID',
    fields: ['amount', 'token'],
    ...values,
  };
}
test('error parsing covers browser, Windows, Python and bare stack locations', () => {
  const frames = stackFrames(
    [
      'TypeError: invalid',
      '    at Object.load (http://127.0.0.1:3000/src/cart.tsx?t=42:12:7)',
      'run@https://app.test/checkout.js:17:11',
      '    at D:\\dev\\store\\src\\price.ts:92:1',
      '  File "/app/orders.py", line 102, in add_order',
      'src/action.js:9',
      'at libs/node_modules/lib/index.js:22:4',
    ].join('\n'),
  );
  assert.deepEqual(
    frames.map((f) => [f.file, f.line, f.column]),
    [
      ['http://127.0.0.1:3000/src/cart.tsx', 12, 7],
      ['https://app.test/checkout.js', 17, 11],
      ['D:/dev/store/src/price.ts', 92, 1],
      ['/app/orders.py', 102, undefined],
      ['src/action.js', 9, undefined],
    ],
  );
});
test('URL, JSON, trace and breadcrumb inputs are reduced before persistence', () => {
  assert.equal(address('https://alice:never@dev.test:8080/shop?a=never#never'), 'https://dev.test:8080/shop');
  assert.equal(address('file:///C:/tmp'), '');
  assert.equal(address('data:application/json,example'), '');
  assert.doesNotMatch(
    scrub(
      'token=never password=never\nAuthorization: Bearer never\nhttps://test.dev/path?q=never\nuser@example.net',
    ),
    /never|user@example/,
  );
  assert.equal(
    errorText({ code: 'NO_AMOUNT', info: 'not included', user: { name: 'abc' }, message: 'error' }),
    'NO_AMOUNT · error',
  );
  const e = parseEvent(
    network({
      headers: { token: 'never' },
      body: 'never',
      payload: 'never',
      trace: 'invalid trace',
      crumbs: [
        { kind: 'input', label: 'never' },
        { kind: 'click', label: 'Pay' },
      ],
    }),
    'cli',
    Date.now(),
  );
  assert.doesNotMatch(JSON.stringify(e), /never|private|aaa|invalid trace/);
  assert.deepEqual(e.fields, ['amount']);
  assert.equal(e.crumbs.length, 1);
  assert.throws(() => parseEvent({ kind: 'request', url: 'javascript:void(0)' }, 'cli', 1));
});
test('same endpoint groups dynamic IDs while keeping host, status, and method distinct', () => {
  const key = (a = {}) => signature(parseEvent(network(a), 'cli', 10));
  assert.equal(key(), key({ url: 'http://localhost:3000/orders/442/pay' }));
  assert.notEqual(key(), key({ url: 'http://localhost:3002/orders/13/pay' }));
  assert.notEqual(key(), key({ method: 'GET' }));
  assert.notEqual(key(), key({ status: 500 }));
  assert.notEqual(key(), key({ url: 'http://localhost:3000/orders/pending/pay' }));
});
test('a retry is idempotent, runs retain a bounded first/last/count and survive restarts', async (t) => {
  const { book, open } = await fixture(t);
  const id = book.observe(network({ uid: 'stable' }), 'extension').id!;
  assert.ok(book.observe(network({ uid: 'stable' }), 'extension').duplicate);
  for (let n = 0; n < 24; n++) book.observe(network({ uid: 'e' + n, trace: 'trace-' + n }), 'extension');
  book.act(id, { type: 'note', text: 'checked the unit conversion' });
  const second = open();
  const detail = second.detail(id);
  assert.equal(detail.samples.length, 16);
  assert.equal(detail.count, 25);
  assert.ok(detail.first < detail.last);
  assert.ok(second.observe(network({ uid: 'stable' }), 'extension').duplicate);
  assert.equal(detail.samples[0]?.trace, 'trace-23');
  assert.equal(second.detail(id, detail.samples[5]!.uid).event.trace, 'trace-18');
  assert.match(detail.brief, /checked the unit conversion/);
  assert.throws(() => second.detail(id, 'early'));
  second.flush();
});
test('a verification needs a fresh matching request then human confirmation, and regressions reopen', async (t) => {
  const { book } = await fixture(t);
  const event = (opts = {}) => book.observe(network(opts), 'extension');
  const id = event().id!;
  assert.throws(() => book.act(id, { type: 'state', state: 'resolved' }), /先开始验证/);
  event({ status: 200, ok: true });
  book.act(id, { type: 'state', state: 'working' });
  const since = book.act(id, { type: 'state', state: 'checking' }).check!.since;
  const pass = { status: 200, message: 'ok', ok: true };
  for (const other of [
    { capturedAt: since - 1 },
    { method: 'PUT' },
    { page: '/other' },
    { url: '/orders/55/pay' },
  ])
    event({ ...pass, ...other });
  assert.equal(book.detail(id).check?.outcome, 'watching');
  assert.throws(() => book.act(id, { type: 'state', state: 'resolved' }), /实际验证/);
  event(pass);
  assert.equal(book.detail(id).check?.outcome, 'passed');
  assert.equal(book.detail(id).state, 'checking');
  assert.equal(book.detail(id).count, 1);
  book.act(id, { type: 'state', state: 'resolved' });
  event();
  assert.equal(book.detail(id).state, 'open');
  assert.equal(book.detail(id).regression, true);
  assert.throws(() => book.act(id, { type: 'state', state: 'muted', version: 1 }), /新的现场/);
  book.act(id, { type: 'state', state: 'muted' });
  event();
  assert.equal(book.detail(id).state, 'muted');
  assert.equal(book.detail(id).count, 3);
});
test('failure with a new status invalidates a pending check without merging unrelated statuses', async (t) => {
  const { book } = await fixture(t);
  const id = book.observe(network(), 'cli').id!;
  book.act(id, { type: 'state', state: 'checking' });
  book.observe(network({ status: 503, message: 'unavailable' }), 'cli');
  assert.equal(book.list().length, 2);
  assert.equal(book.detail(id).check?.outcome, 'failed');
  assert.equal(book.detail(id).state, 'open');
});
test('manual verification records evidence, and related issues require shared interaction or trace', async (t) => {
  const { book } = await fixture(t);
  const id = book.observe(network({ interaction: 'same' }), 'cli').id!;
  const linked = book.observe(
    { kind: 'exception', message: 'failed to render', interaction: 'same', page: 'http://localhost:3000/cart' },
    'cli',
  ).id!;
  book.observe(
    { kind: 'exception', message: 'unrelated', interaction: 'other', page: 'http://localhost:3000/cart' },
    'cli',
  );
  assert.deepEqual(
    book.detail(id).related.map((r) => r.id),
    [linked],
  );
  book.act(linked, { type: 'state', state: 'checking' });
  book.act(linked, { type: 'state', state: 'resolved', text: '已核对页面' });
  assert.match(book.detail(linked).log[0]!.text, /已核对页面/);
});
test('plain rules support combined conditions, precedence, deactivation and history re-evaluation', async (t) => {
  const { book, root } = await fixture(t);
  await writeFile(
    path.join(root, 'traceway.json'),
    JSON.stringify({ rules: [{ id: 'stock', name: '库存', match: { status: 422 }, hint: '文件建议' }] }),
  );
  await book.index.refresh();
  const id = book.observe(network(), 'cli').id!;
  assert.equal(book.detail(id).finding.rule?.fromFile, true);
  const rule = parseRule({
    name: '金额',
    level: 'P0',
    match: { kind: 'request', contains: 'amount', path: '/orders/*/pay', status: 422 },
    hint: '检查分与元的转换。',
  });
  book.rule(rule);
  assert.equal(book.detail(id).finding.explanation, rule.hint);
  assert.equal(book.detail(id).level, 'P0');
  assert.equal(matches(rule, parseEvent(network({ status: 410 }), 'cli', 1)), false);
  book.rule({ ...rule, disabled: true });
  assert.equal(book.detail(id).finding.rule?.name, '库存');
  assert.throws(() => book.rule(book.index.fileRules[0], true));
  assert.equal(glob('/a/*/b*/part', '/a/orders/billing/part'), true);
  assert.equal(glob('/a/*/b*/part', '/a/orders/billing/parts'), false);
  assert.throws(() => parseRule({ name: 'Bad', match: {}, hint: 'no conditions' }));
});
test('pasted text parses request method and keeps URL parameters out of disk and exports', async (t) => {
  const { book, dir } = await fixture(t);
  const id = book.observe(
    { stack: 'POST /api/item?token=never 500\n    at Cart (src/cart.ts:19:4)' },
    'paste',
  ).id!;
  const d = book.detail(id);
  assert.equal(d.kind, 'request');
  assert.equal(d.event.method, 'POST');
  assert.equal(d.event.status, 500);
  assert.doesNotMatch(d.brief, /never/);
  assert.doesNotMatch(await readFile(path.join(dir, 'sample.json'), 'utf8'), /never/);
});
