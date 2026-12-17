import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { Traceway, createTools } from '../src/server/plugin';
import { changes, pickHunk } from '../src/server/git';
import { mapData, groupEntries, nodeHeight } from '../src/ui/map-data';
import type { Summary } from '../src/shared/model';
import { splitLog } from '../src/server/logs';

async function instance(t: TestContext, demo = false) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'traceway-api-'));
  const home = path.join(dir, 'home');
  const make = () => new Traceway({ port: 0, assets: process.cwd(), home, demo });
  const service = await make().start();
  t.after(async () => {
    await service.stop();
    await rm(dir, { recursive: true, force: true });
  });
  const folder = async (name: string, text: string) => {
    const root = path.join(dir, name);
    await mkdir(root);
    await writeFile(path.join(root, 'app.ts'), text);
    return root;
  };
  const post = (route: string, data: unknown) =>
    fetch(service.url + route, {
      method: 'POST',
      body: JSON.stringify(data),
      headers: { 'Content-Type': 'application/json' },
    });
  return { dir, service, home, make, folder, post };
}
test('the example triggers real HTTP failures, switches to working code and never silently resolves', async (t) => {
  const { service, post } = await instance(t, true);
  const board = await service.board('playground');
  assert.equal(board.entries.length, 6);
  const pay = board.entries[0]!;
  const book = await service.book('playground');
  assert.equal(pay.count, 3);
  assert.equal(pay.status, 422);
  const found = book.detail(pay.id);
  assert.equal(found.locations[found.startAt]?.file, 'server/payment.mjs');
  assert.ok(found.locations.some((l) => l.file === 'web/checkout.mjs'));
  await post('/api/action?id=' + pay.id, { type: 'state', state: 'checking' });
  const result = (await (await post('/api/lab', { scenario: 'payment', fixed: true })).json()) as {
    status: number;
  };
  assert.equal(result.status, 200);
  assert.equal(book.detail(pay.id).check?.outcome, 'passed');
  assert.match(book.detail(pay.id).check!.after!.message, /12850 分/);
  assert.equal(book.detail(pay.id).state, 'checking');
  await post('/api/lab', { scenario: 'payment', fixed: false });
  assert.equal(book.detail(pay.id).check?.outcome, 'failed');
});
test('project scopes remain independent and only ticket-bound code is available, including after restart', async (t) => {
  const { service, post, folder, make } = await instance(t);
  const a = await folder('one', 'const project = 123;'),
    b = await folder('two', 'const other = 321;');
  const id = async (root: string) =>
    ((await (await post('/api/project', { root })).json()) as { id: string }).id;
  const one = await id(a),
    two = await id(b);
  await post('/api/observe?project=' + one, { channel: 'paste', stack: 'Error: local\n at here (app.ts:1:2)' });
  await post('/api/coverage?project=' + one, { page: 'http://localhost:5173/page?q=hide' });
  const boardOne = await service.board(one),
    boardTwo = await service.board(two);
  assert.equal(boardTwo.entries.length, 0);
  assert.equal(boardOne.entries.length, 1);
  assert.deepEqual(boardOne.project.activePages, ['http://localhost:5173/page']);
  assert.deepEqual(boardTwo.project.activePages, []);
  const route = '/api/source?id=TW-001&location=0&project=';
  const response = await fetch(service.url + route + one);
  assert.match(await response.text(), /const project/);
  assert.equal((await fetch(service.url + route + two)).status, 404);
  assert.equal((await fetch(service.url + route + one + '&sample=unknown')).status, 404);
  assert.equal((await fetch(service.url + '/api/board?project=missing')).status, 404);
  assert.equal(
    (await fetch(service.url + '/api/board', { headers: { Origin: 'https://unrelated.invalid' } })).status,
    403,
  );
  assert.equal((await post('/api/lab?project=' + one, { scenario: 'payment' })).status, 400);
  assert.equal((await post('/api/clear?project=' + one, { confirm: two })).status, 400);
  assert.deepEqual(await readdir(a), ['app.ts']);
  await service.stop();
  const other = await make().start();
  try {
    assert.equal((await other.board(one)).entries.length, 1);
    assert.deepEqual((await other.board(one)).project.activePages, []);
  } finally {
    await other.stop();
  }
});
test('GET and mutation contracts reject wrong formats and unsupported event payloads', async (t) => {
  const { service, post } = await instance(t);
  assert.equal((await post('/api/observe', { kind: 'incorrect' })).status, 400);
  assert.equal((await post('/api/observe', { message: 'a'.repeat(100000) })).status, 413);
  assert.equal((await fetch(service.url + '/api/observe', { method: 'POST', body: '{}' })).status, 415);
  assert.equal((await fetch(service.url + '/api/project')).status, 404);
  assert.equal((await post('/api/project', { root: 'not-an-absolute-path' })).status, 400);
  assert.equal((await post('/api/rule', { rule: { name: 'test', hint: 'data', match: {} } })).status, 400);
});
test('batch import splits compiler, exception, Python and network diagnostics and ignores unrelated output', async (t) => {
  const lines = [
    'Running project tests',
    'irrelevant context should stay private',
    '\x1b[31mapp.ts(9,2): error TS2322: Type string is not assignable.\x1b[0m',
    'app.ts(9,2): error TS2322: Type string is not assignable.',
    'app.ts:3:7 - error TS2307: Cannot find module cart',
    'TypeError: invalid price',
    '  at price (app.ts:17:2)',
    'Traceback (most recent call last):',
    ' File "orders.py", line 24, in total',
    'ValueError: invalid total',
    'POST /orders/93?token=private 502',
  ].join('\n');
  const records = splitLog(lines);
  assert.equal(records.length, 6);
  assert.deepEqual(
    records.map((x) => x.kind),
    ['build', 'build', 'build', 'exception', 'exception', 'request'],
  );
  assert.doesNotMatch(JSON.stringify(records), /private|irrelevant/);
  assert.equal(records[2]!.frames[0]?.column, 7);
  assert.equal(records[4]!.frames[0]?.line, 24);
  assert.equal(splitLog('Everything passed, 9 tests').length, 0);
  const { service, post, folder } = await instance(t);
  const id = await service.addProject(await folder('logs', 'const a = 1;'));
  const res = await post('/api/import?project=' + id, { text: lines });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { id: 'TW-001', events: 6, tickets: 5 });
  const book = await service.book(id);
  assert.equal(book.detail('TW-001').count, 2);
  assert.match(book.detail('TW-001').finding.headline, /目标类型/);
  assert.equal(book.detail('TW-005').event.status, 502);
});
test('DSH tool contract supports listing, inspecting, taking notes and opening a verification window', async (t) => {
  const { service } = await instance(t, true);
  const tools = createTools(Promise.resolve(service));
  assert.equal(tools.length, 13);
  const call = (name: string, args: Record<string, unknown>) =>
    tools.find((tool) => tool.name === 'traceway_' + name)!.execute(args);
  const list = JSON.parse(await call('list', { project: 'playground', query: '1086' }));
  assert.equal(list.entries.length, 1);
  const ticket = list.entries[0].id;
  assert.match(await call('inspect', { ticket }), /校验|12850/);
  assert.match(await call('note', { ticket, text: '已加金额测试' }), /saved/);
  assert.match(await call('check', { ticket }), /checking/);
  assert.match(await call('check', { ticket }), /只有待处理/);
  const detail = (await service.book('playground')).detail(ticket);
  assert.match(detail.brief, /已加金额测试/);
  assert.equal(detail.state, 'checking');
  assert.match(await call('inspect', { ticket: 'TW-999' }), /不在当前项目/);
});
test('project lookup finds symbols, text, actual URLs and file:line:column, preserving manual locations and original evidence', async (t) => {
  const { service, post, make } = await instance(t, true);
  const book = await service.book('playground');
  assert.equal(book.index.search('charge')[0]?.file, 'server/payment.mjs');
  assert.equal(book.index.search('POST /api/orders/100/pay')[0]?.via, '路由');
  assert.equal(book.index.search('AMOUNT_UNIT_INVALID')[0]?.line, 8);
  assert.equal(book.index.search('web/checkout.mjs:3:18')[0]?.line, 3);
  assert.deepEqual(book.index.search(''), []);
  const d = book.list()[0]!;
  const api = '/api/anchor?project=playground&id=' + d.id;
  assert.equal((await post(api, { file: '../unrelated.js', line: 1 })).status, 404);
  assert.equal((await post(api, { file: 'web/checkout.mjs', line: 99999 })).status, 400);
  assert.equal((await post(api, { file: 'web/checkout.mjs', line: 3 })).status, 200);
  assert.equal(book.detail(d.id).locations[0]!.role, 'manual');
  assert.equal(book.detail(d.id).locations[0]!.line, 3);
  assert.match(book.detail(d.id).brief, /payment\.mjs:8/);
  assert.equal(book.list()[0]!.file, 'web/checkout.mjs:3');
  await service.stop();
  const other = await make().start();
  try {
    const reopened = await other.book('playground');
    assert.equal(reopened.detail(d.id).anchor?.line, 3);
    await reopened.anchor(d.id);
    assert.equal(reopened.list()[0]!.file, 'server/payment.mjs:8');
  } finally {
    await other.stop();
  }
});
test('Git inspection compares working tree and latest commit without writing the project', async (t) => {
  const { service, folder } = await instance(t);
  const root = await folder('repo', 'export const price = 10;\n');
  const git = (...args: string[]) =>
    execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', windowsHide: true });
  git('init', '-q');
  git('config', 'core.autocrlf', 'false');
  git('add', 'app.ts');
  git(
    '-c',
    'user.name=Traceway Test',
    '-c',
    'user.email=traceway@example.invalid',
    '-c',
    'commit.gpgSign=false',
    'commit',
    '-qm',
    'initial price',
  );
  await writeFile(path.join(root, 'app.ts'), 'export const price = 42;\n');
  const selected = await service.addProject(root);
  const before = git('status', '--porcelain');
  const book = await service.book(selected);
  assert.ok(book.index.modified.has('app.ts'));
  const local = await changes(root, 'app.ts', 1, 'working');
  assert.equal(local.near, true);
  assert.equal(local.plus, 1);
  assert.equal(local.minus, 1);
  assert.match(local.lines.find((l) => l.kind === 'add')!.text, /42/);
  const latest = await changes(root, 'app.ts', 1, 'commit');
  assert.match(latest.commit!.title, /initial price/);
  assert.match(latest.lines.find((l) => l.kind === 'add')!.text, /10/);
  assert.equal(before, git('status', '--porcelain'));
  assert.equal(await readFile(path.join(root, 'app.ts'), 'utf8'), 'export const price = 42;\n');
});
test('Git hunk picker chooses nearby text, preserves old/new line numbers and limits large changes', () => {
  const diff = '@@ -1,2 +1,2 @@\n OLD\n-before\n+after\n@@ -100,2 +100,2 @@\n text\n-before2\n+after2\n';
  const picked = pickHunk(diff, 101);
  assert.equal(picked.parts, 2);
  assert.equal(picked.plus, 2);
  assert.equal(picked.lines.at(-1)?.newNo, 101);
  assert.equal(picked.lines.at(-1)?.text, 'after2');
  assert.equal(pickHunk(diff, 72).near, false);
  assert.equal(pickHunk('@@ -1 +1,400 @@\n' + '+new\n'.repeat(400), 80).lines.length, 96);
});
test('map layout separates clusters, including duplicate paths, unknown nodes, and high fan-in', () => {
  const entries = Array.from(
    { length: 12 },
    (_, i) =>
      ({
        id: 'TW-' + i,
        page: 'http://localhost/page/' + Math.abs(5 - i),
        file: i % 4 === 0 ? undefined : 'src/mod' + (i % 5) + '.ts:' + (i + 3),
        level: 'P1',
        last: 100 - i,
        count: i + 1,
      }) as Summary,
  );
  for (const mode of ['file', 'page'] as const) {
    const graph = mapData(groupEntries(entries, mode));
    assert.equal(graph.rows.length, entries.length);
    for (const column of [graph.files, graph.pages]) {
      const sum = column.reduce((n, g) => n + g.count, 0);
      assert.equal(sum, 78);
      column.forEach((node, i) => {
        assert.ok(node.y >= nodeHeight / 2 && node.y + nodeHeight / 2 < graph.height);
        if (i) assert.ok(node.y - column[i - 1]!.y > nodeHeight);
      });
    }
  }
});
