import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { Traceway } from '../src/server/service';
import { EngineeringHost, sensitiveRequest } from '../src/server/engineering/host';
import { pickTarget, targets, staticReview, localPath, checkOutcome } from '../src/server/engineering/local';
import { maskRows, parseSchema } from '../src/server/engineering/data';
import { loopback, parseCommunity } from '../src/server/engineering/connectors';
import { parseSteps } from '../src/server/engineering/browser';
import { classify, splitDocument } from '../src/server/engineering/documents';
import {
  preferenceCandidates,
  selectRoute,
  type ToolId,
  type Report,
  type Fields,
} from '../src/shared/engineering';
import type { Channel } from '../src/server/team';
import type { Host } from '../src/server/plugin';
import { DatabaseSync } from 'node:sqlite';

async function fixture(t: TestContext, channel?: Channel) {
  const dir = await fs.mkdtemp(join(tmpdir(), 'tw-engineering-')),
    root = join(dir, 'sandbox'),
    home = join(dir, 'private');
  await fs.mkdir(root);
  const manifest = {
    name: 'fixture',
    scripts: {
      test: 'node --test unit.mjs',
      bench: 'node -e "console.log(42)"',
      lint: 'node -e "console.error(\'Example.ts(12,3): error TS9999: example\');process.exitCode=1"',
      check: 'node -e "setTimeout(()=>{},30000)"',
    },
    dependencies: { sample: '1.0.0' },
  };
  await fs.writeFile(join(root, 'package.json'), JSON.stringify(manifest));
  await fs.writeFile(
    join(root, 'package-lock.json'),
    JSON.stringify({
      lockfileVersion: 3,
      packages: {
        'node_modules/sample': { version: '1.0.0', license: 'GPL-3.0-only' },
        'node_modules/sample2': { version: '2.0.0', license: 'MIT' },
      },
    }),
  );
  await fs.writeFile(join(root, 'unit.mjs'), "import {test} from 'node:test'; test('works',()=>{});");
  await fs.writeFile(join(root, 'Example.ts'), 'export function sum(a:number,b:number){return a+b}\n');
  await fs.writeFile(join(root, 'main.ts'), "import {sum} from './Example';export const answer=sum(21,21);");
  await fs.writeFile(join(root, '.env.example'), 'TEST_SECRET_EXAMPLE=no-secret-here\nOTHER_NAME=\n');
  await fs.writeFile(join(root, '.env'), 'TEST_SECRET_EXAMPLE=private-value-never-print\n');
  const svc = new Traceway({ root, home, assets: process.cwd(), port: 0, demo: false, channel });
  await svc.start();
  const id = svc.defaultProject,
    engine = svc.engine;
  t.after(async () => {
    await svc.stop();
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 160 });
  });
  const run = async (tool: ToolId, fields: Fields = {}, req = randomUUID() as string, allowFailure = false) => {
    const report = await engine.start(id, tool, fields, req);
    for (let i = 0; i < 600 && report.status === 'running'; i++) await delay(40);
    if (!allowFailure)
      assert.ok(['attention', 'done'].includes(report.status), tool + ' ' + report.status + ' ' + report.text);
    return report;
  };
  const output = async (r: Report, file: string) =>
    fs.readFile((await engine.asset(id, r.id, file)).path, 'utf8');
  return { root, dir, home, id, engine, svc, run, output, manifest };
}
test('project checks route to the nearest package and validate the exact script and outcome', async (t) => {
  const { run, root, output, manifest } = await fixture(t);
  await fs.mkdir(join(root, 'nested'));
  await fs.writeFile(
    join(root, 'nested/package.json'),
    JSON.stringify({ name: 'client', scripts: { test: 'node --test' } }),
  );
  const list = await targets(root),
    target = list.find((i) => i.path === '.')!;
  assert.equal(pickTarget(list, ['nested/src/index.ts'])?.path, 'nested');
  const doc = await run('doctor');
  assert.doesNotMatch(JSON.stringify(doc), /private-value-never-print/);
  assert.match(JSON.stringify(doc), /OTHER_NAME/);
  const ok = await run('verify', { script: 'test', hash: target.checks.find((x) => x.id === 'test')!.hash });
  assert.equal(ok.status, 'done');
  assert.match(await output(ok, 'report.md'), /1 项通过/);
  const bad = await run('verify', { script: 'lint', hash: target.checks.find((x) => x.id === 'lint')!.hash });
  assert.equal(bad.status, 'attention');
  assert.match(bad.draft!, /TS9999/);
  assert.equal(bad.table?.rows[0]?.[0], 'Example.ts:12');
  await fs.writeFile(
    join(root, 'package.json'),
    JSON.stringify({ ...manifest, scripts: { test: 'node --version' } }),
  );
  const stale = await run(
    'verify',
    { script: 'test', hash: target.checks.find((x) => x.id === 'test')!.hash },
    randomUUID(),
    true,
  );
  assert.equal(stale.status, 'failed');
  assert.equal(
    checkOutcome({ code: 0, ms: 3, output: '# tests 0\n# pass 0', timeout: false, truncated: false }, 'test')
      .valid,
    false,
  );
});
test('run requests are idempotent, cancellable, scope-bound and isolated from the public listener', async (t) => {
  const { engine, root, id, svc, run } = await fixture(t);
  const target = (await targets(root))[0]!;
  const request = randomUUID(),
    first = await engine.start(
      id,
      'verify',
      { script: 'check', hash: target.checks.find((v) => v.id === 'check')!.hash },
      request,
    );
  assert.equal((await engine.start(id, 'verify', {}, request)).id, first.id);
  await delay(450);
  await engine.api(id, 'stop', { id: first.id }, new URLSearchParams());
  for (let i = 0; i < 100 && first.status === 'running'; i++) await delay(50);
  assert.equal(first.status, 'cancelled');
  const r = await run('doctor');
  await assert.rejects(engine.asset(id, r.id, '../project.json'));
  await assert.rejects(engine.asset('playground', r.id, 'report.md'));
  await assert.rejects(localPath(root, '../private/project.json'));
  await assert.rejects(localPath(root, '.env'));
  assert.equal((await fetch(svc.url + '/api/engineering/state?project=' + id)).status, 403);
  assert.equal(
    (
      await fetch(svc.url + '/api/engineering/run?project=' + id, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      })
    ).status,
    403,
  );
});
test('PRD import preserves acceptance and the requirements board follows human acceptance', async (t) => {
  const { run, svc, id, engine } = await fixture(t);
  const text =
    '# 订单搜索\n## 功能\n- 精确查询 → 按编号返回一项\n- 清除筛选 → 恢复全部\n## 限制\n不修改其他页面';
  const doc = splitDocument(text);
  assert.equal(doc.slices.length, 2);
  assert.equal(doc.slices[1]!.acceptance, '恢复全部');
  const r = await run('prd', { source: 'paste', value: text, save: true });
  assert.ok(r.doc);
  const lib = svc.libraries.get(id)!,
    d = lib.requirement(r.doc!);
  assert.equal(d.confirmed, undefined);
  await lib.modify(d.id, { action: 'confirm', version: d.version });
  await lib.modify(d.id, {
    action: 'tasks',
    ids: d.content.slices.map((s) => s.id),
    version: d.version,
    strategy: 'ask',
  });
  const board = (await engine.state(id)).checklist[0]!;
  assert.equal(board.done, 0);
  const team = svc.teams.get(id)!;
  const task = board.items[0]!.task!,
    claim = team.claim(task, 'guide', 'test');
  team.submit(task, 'guide', claim.runId, { outcome: 'done', summary: '只读复核完成' });
  assert.equal((await engine.state(id)).checklist[0]!.done, 0);
  await team.command(task, { action: 'accept', text: '人工核对完成' });
  assert.equal((await engine.state(id)).checklist[0]!.done, 1);
});
test('review distinguishes staged changes, redacts secrets, and does not commit', async (t) => {
  const { run, root, output } = await fixture(t);
  const git = (...args: string[]) =>
    execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', windowsHide: true });
  git('init', '--quiet');
  git('add', 'Example.ts');
  await fs.writeFile(join(root, 'Example.ts'), 'const another: any = 25;\n');
  const staged = await run('review', { scope: 'staged' });
  assert.equal(staged.status, 'done');
  assert.doesNotMatch(await output(staged, 'changes.diff'), /another/);
  const working = await run('review', { scope: 'working' });
  assert.equal(working.status, 'attention');
  assert.ok(working.table?.rows.some((x) => x[2]?.includes('类型')));
  assert.ok(
    staticReview('+++ b/a.ts\n@@ -1,0 +1,2 @@\n+const password = "abcdefghij";').some(
      (f) => f.severity === 'block',
    ),
  );
  assert.ok(sensitiveRequest({ name: 'write', arguments: { file_path: 'src/.env' } }));
  assert.equal(sensitiveRequest({ name: 'read', arguments: { file_path: './package.json' } }), '');
  assert.ok(sensitiveRequest({ name: 'apply_patch', arguments: { patch: '*** Update File: secrets/a.ts' } }));
  assert.equal(git('diff', '--cached', '--name-only').trim(), 'Example.ts');
});
test('independent solution sessions use different directories, measured results and never overwrite originals', async (t) => {
  let host: EngineeringHost;
  const dirs = new Map<string, string>();
  let active = 0,
    max = 0;
  const channel: Channel = {
    info: () => ({ connected: true }),
    create: async (cwd) => {
      const sid = randomUUID();
      dirs.set(sid, cwd);
      return sid;
    },
    cancel: async () => {},
    send: async (sid) => {
      active++;
      max = Math.max(max, active);
      await delay(100);
      await fs.writeFile(join(dirs.get(sid)!, 'Example.ts'), 'export const id=' + JSON.stringify(sid) + ';');
      active--;
      host.event(sid, 'assistant/message', { message: { content: [{ type: 'text', text: '已交付' }] } });
      host.event(sid, 'turn/end', { reason: { kind: 'completed' } });
    },
  };
  const { run, root, svc, engine } = await fixture(t, channel);
  const routes: any[] = [];
  let guard: (e: any) => unknown = () => undefined;
  const services: Record<string, unknown> = {
    tools: {
      guard: (fn: typeof guard) => {
        guard = fn;
        return () => {};
      },
    },
    sessionController: {
      modelCatalog: async () => ({ groups: [{ id: 'local', models: [{ id: 'small' }, { id: 'big' }] }] }),
    },
    agents: { get: () => ({ model: { select: (v: unknown) => routes.push(v) } }) },
  };
  host = new EngineeringHost(svc, { get: (k) => services[k] });
  engine.host = host;
  const target = (await targets(root))[0]!;
  const r = await run('compare', {
    goal: '增加示例函数',
    ideas: '函数方案\n常量方案',
    script: 'bench',
    signature: target.signature,
    model0: 'local/small',
    model1: 'local/big',
  });
  assert.equal(max, 2);
  assert.equal(new Set(dirs.values()).size, 2);
  assert.equal(r.options?.length, 2);
  assert.ok(r.options?.every((x) => x.passed && x.time));
  assert.equal(routes.length, 2);
  assert.match(await fs.readFile(join(root, 'Example.ts'), 'utf8'), /function sum/);
  for (const dir of dirs.values()) await assert.rejects(fs.access(join(dir, '.env')));
  assert.equal(guard({ name: 'read' }), undefined);
});
test('independent review restricts modification tools and preserves other DSH sessions', async (t) => {
  let host: EngineeringHost,
    guard: (input: any) => string | undefined = () => undefined;
  const channel: Channel = {
    info: () => ({ connected: true }),
    create: async () => randomUUID(),
    cancel: async () => {},
    send: async (sid) => {
      const exec = { agent: { session: { id: sid } }, name: 'write', arguments: { file_path: 'Example.ts' } };
      assert.ok(guard(exec));
      assert.ok(guard({ ...exec, name: 'pwsh' }));
      assert.equal(guard({ ...exec, name: 'read' }), undefined);
      assert.equal(guard({ ...exec, agent: { session: { id: 'other' } } }), undefined);
      host.event(sid, 'assistant/message', { message: { content: [{ type: 'text', text: '检查边界条件' }] } });
      host.event(sid, 'turn/end', { reason: { kind: 'completed' } });
    },
  };
  const { svc, root, id, engine } = await fixture(t, channel);
  const ctx: Host = {
    get: (key) =>
      key === 'tools'
        ? {
            guard: (fn: typeof guard) => {
              guard = fn;
              return () => {};
            },
          }
        : undefined,
  };
  host = new EngineeringHost(svc, ctx);
  engine.host = host;
  const result = await host.dispatch(
    root,
    'review',
    '测试',
    '审核',
    engine.settings(id),
    undefined,
    new AbortController().signal,
    () => {},
  );
  assert.equal(result, '检查边界条件');
});
test('turn reconciliation defers lookup, ignores obsolete records and never duplicates a check', async (t) => {
  const { svc, root, id, engine } = await fixture(t);
  let ready = false;
  const api = {
    summary: () =>
      ready
        ? {
            cwd: root,
            turn: 2,
            files: [
              { path: 'Example.ts', added: 1, deleted: 0 },
              { path: '.env', added: 1, deleted: 0 },
            ],
            total: 2,
          }
        : undefined,
  };
  const host = new EngineeringHost(svc, { get: (key) => (key === 'workspaceChanges' ? api : undefined) });
  engine.host = host;
  host.event('session', 'workspace/changes', { turn: 2 }, 8);
  ready = true;
  await delay(30);
  const turn = (await engine.state(id)).changes[0]!;
  assert.equal(turn.seq, 8);
  assert.equal(turn.files.length, 1);
  assert.ok(turn.partial);
  engine.recordTurn(id, { ...turn, seq: 7 });
  assert.equal((await engine.state(id)).changes.length, 1);
  engine.usage(id, 'abc', 'local/one', { inputTokens: 9, outputTokens: 3, cacheReadTokens: 12 });
  engine.usage(id, 'abc', 'local/one', { inputTokens: 9 });
  assert.equal((await engine.state(id)).activity[0]?.calls, 1);
});
test('structured data generator creates deterministic parent links in SQLite and CSV, masks in memory', async (t) => {
  const { run, engine, id, output } = await fixture(t);
  const schema =
    'CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT);\nCREATE TABLE orders (id INT, user_id INT REFERENCES users(id), price INT);';
  assert.equal(parseSchema(schema)[1]?.fields[1]?.parent, 'users');
  assert.equal(parseSchema('model Item {\n id Int @id\n name String\n}')[0]?.fields.length, 2);
  const opts = { schema, count: 120, seed: 'fixture', rules: '{"orders.price":{"min":11,"max":15}}' };
  const r = await run('mock', { ...opts, format: 'sqlite' });
  const db = new DatabaseSync((await engine.asset(id, r.id, 'sample.sqlite')).path, { readOnly: true });
  try {
    assert.equal(
      db
        .prepare(
          'select count(*) n from orders o join users u on o.user_id=u.id where o.price between 11 and 15',
        )
        .get()?.n,
      120,
    );
  } finally {
    db.close();
  }
  const csv1 = await run('mock', { ...opts, format: 'csv' }),
    csv2 = await run('mock', { ...opts, format: 'csv' });
  assert.equal(await output(csv1, 'orders.csv'), await output(csv2, 'orders.csv'));
  const masked = maskRows([
    { id: 5, phone: '13800000000', email: 'person@example.org', token: 'ABC' },
    { user_id: 5, source: { phone: '13800000000' } },
  ]);
  assert.equal(masked.data[0]!.id, masked.data[1]!.user_id);
  assert.doesNotMatch(JSON.stringify(masked.data), /13800000000|person@|ABC/);
  const result = await run('mask', { source: 'paste', value: 'name,email\nAlpha,name@example.com' });
  assert.doesNotMatch(await output(result, 'masked.json'), /Alpha|example\.com/);
});
test('delivery reports, diagrams, contract, code, log and manual approval flows are usable offline', async (t) => {
  const { run, output, engine, id, root, svc } = await fixture(t);
  const p = await run('prompt', { goal: '修复边界', files: 'Example.ts', mode: 'review' });
  assert.match(p.draft!, /只做独立审查/);
  const api = await run('contract', {
    value: JSON.stringify({
      openapi: '3.0.3',
      paths: { '/orders/{id}': { get: { operationId: 'find', responses: { 200: { description: 'ok' } } } } },
    }),
  });
  assert.match(await output(api, 'api-client.ts'), /await fetch/);
  const store = await run('scaffold', { name: 'Payment', columns: 'amount:number,title:string' });
  assert.match(await output(store, 'payment.ts'), /createPaymentStore/);
  await run('scaffold', { name: '../file' }, randomUUID(), true).then((r) => assert.equal(r.status, 'failed'));
  const graph = await run('diagram', { focus: 'Example' });
  assert.match(await output(graph, 'architecture.mmd'), /flowchart LR/);
  assert.ok(graph.edges?.length);
  const logs = await run('logs', {
    source: 'paste',
    value: 'Example.ts(8,1): error TS1234: wrong value',
    import: true,
  });
  assert.match(JSON.stringify(logs.table), /TS1234/);
  assert.equal(svc.books.get(id)?.list().length, 1);
  const community = await run('community', {
    platform: 'paste',
    value: '[{"number":2,"title":"页面崩溃"},{"number":3,"title":"Review","pull_request":{}}]',
  });
  assert.match(community.text, /复现/);
  assert.equal(parseCommunity('[{"title":"新增"}]')[0]?.category, '需求');
  const dependencies = await run('packages');
  assert.equal(dependencies.metrics?.[1]?.value, '1');
  await engine.configure(id, { action: 'decision', title: '单位', body: '整数分' });
  await engine.configure(id, { action: 'decision', title: '单位', body: '厘' });
  assert.equal(engine.decisions(id).length, 1);
  assert.match((await run('handoff')).text, /单位 · 厘/);
  assert.match((await run('summary', { days: 7 })).text, /开发周报/);
  assert.equal(selectRoute('auto', '重构缓存策略'), 'strong');
  assert.ok(preferenceCandidates(['any', 'any', '缺少测试']).some((v) => v.count === 2));
  await fs.writeFile(join(root, '发票.pdf'), 'fixture');
  assert.equal(classify('技术手册.md'), '技术资料');
  const plan = await run('archive', { location: 'project', path: '.' });
  assert.ok(plan.table?.rows.some((v) => v[1] === '发票'));
  const copied = await run('archive', { location: 'project', path: '.', copy: true, signature: plan.version! });
  assert.ok(Number(copied.metrics?.[2]?.value) > 0);
  assert.equal(await fs.readFile(join(root, '发票.pdf'), 'utf8'), 'fixture');
});
test('local performance sampler is bounded, rejects external destinations and avoids redirect following', async (t) => {
  const { run } = await fixture(t);
  await assert.rejects(loopback('https://example.com/', []));
  await assert.rejects(loopback('http://127.0.0.1:18765/', [18765]));
  assert.throws(() => parseSteps('输入 密码 = sample'));
  assert.throws(() => parseSteps('等待 5000'));
  assert.equal(parseSteps('点击 按钮\n出现 成功').length, 2);
  let count = 0;
  const s = createServer((req, res) => {
    count++;
    if (req.url === '/redirect') res.writeHead(302, { Location: '/else' });
    res.end('ok');
  });
  t.after(() => {
    s.closeAllConnections();
    s.close();
  });
  await new Promise<void>((resolve) => s.listen(0, '127.0.0.1', resolve));
  const addr = s.address();
  assert.ok(addr && typeof addr === 'object');
  const url = 'http://127.0.0.1:' + addr.port;
  const small = await run('load', { url, count: 12, concurrency: 3 });
  assert.equal(small.metrics?.[0]?.value, '12/12');
  assert.equal(count, 12);
  const redirected = await run('load', { url: url + '/redirect', count: 1 });
  assert.equal(redirected.status, 'attention');
  assert.equal(count, 13);
});
