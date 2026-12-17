import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { applyPatch } from 'diff';
import { randomUUID } from 'node:crypto';
import { Traceway } from '../src/server/service';
import { EngineeringHost } from '../src/server/engineering/host';
import {
  candidateReadAllowed,
  candidateWriteAllowed,
  checkOutcome,
  discoverTarget,
  fingerprint,
  hash,
  localPath,
  pickTarget,
  publicDiff,
  reviewDiff,
  runProcess,
  safeText,
  targets,
} from '../src/server/engineering/local';
import {
  copyBaseline,
  diffCopy,
  reversePreview,
  verificationFreshness,
} from '../src/server/engineering/checks';
import { parseSteps } from '../src/server/engineering/browser';
import type { Channel } from '../src/server/team';
import type { Fields, ToolId } from '../src/shared/engineering';

async function fixture(t: TestContext, channel?: Channel) {
  const directory = await fs.mkdtemp(path.join(tmpdir(), 'tw-quality-'));
  const root = path.join(directory, '临时项目 with spaces');
  await fs.mkdir(root);
  const write = async (filename: string, body: string) => {
    const full = path.join(root, filename);
    await fs.mkdir(path.dirname(full), { recursive: true });
    await fs.writeFile(full, body);
  };
  await write('main.ts', 'export const count = 1;\n');
  await write(
    'package.json',
    JSON.stringify({
      name: 'demo',
      scripts: { test: 'node --test unit.mjs', bench: 'node runner.mjs', check: 'node change.mjs' },
    }),
  );
  await write('unit.mjs', "import {test} from 'node:test'; test('smoke',()=>{});");
  await write('runner.mjs', 'console.log("complete");\n');
  await write(
    'change.mjs',
    "import fs from 'node:fs'; fs.writeFileSync('main.ts','export const count = 4;\\n')",
  );
  const svc = new Traceway({
    root,
    home: path.join(directory, 'reports'),
    port: 0,
    demo: false,
    assets: process.cwd(),
    channel,
  });
  await svc.start();
  const id = svc.defaultProject;
  const run = async (tool: ToolId, fields: Fields) => {
    const report = await svc.engine.start(id, tool, fields, randomUUID());
    for (let i = 0; i < 1000 && report.status === 'running'; i++) await delay(45);
    assert.notEqual(report.status, 'running');
    return report;
  };
  t.after(async () => {
    await svc.stop();
    const actual = await fs.realpath(directory);
    assert.equal(path.dirname(actual), await fs.realpath(tmpdir()));
    assert.match(path.basename(actual), /^tw-quality-/);
    await fs.rm(actual, { recursive: true, force: true, maxRetries: 7, retryDelay: 200 });
  });
  const git = (...args: string[]) =>
    execFileSync('git', ['-C', root, '-c', 'core.autocrlf=false', ...args], {
      encoding: 'utf8',
      windowsHide: true,
    });
  return { svc, root, directory, id, write, run, git };
}
test('quality · nested execution binds parent manifest, lock, pre/post scripts and root choice', async (t) => {
  const { root, write } = await fixture(t);
  await write('pnpm-workspace.yaml', 'packages: ["modules/*"]\n');
  await write('pnpm-lock.yaml', 'lockfileVersion: 9\n');
  await write(
    'modules/client/package.json',
    JSON.stringify({
      scripts: { pretest: 'node before.mjs', test: 'node --test', posttest: 'node after.mjs' },
    }),
  );
  await write('modules/client/source.ts', 'export const app = 1;');
  const list = await targets(root);
  const child = pickTarget(list, ['modules/client/source.ts']);
  assert.equal(child?.path, 'modules/client');
  assert.equal(child.manager, 'pnpm');
  assert.deepEqual(child.locks, ['../../pnpm-lock.yaml']);
  assert.match(child.checks[0]!.command, /pretest.*posttest/);
  assert.equal(pickTarget(list, [])?.path, '.');
  assert.equal(pickTarget(list, ['unrelated.ts'])?.path, '.');
  await write('pnpm-lock.yaml', 'lockfileVersion: 9\n# dependency change\n');
  const next = await discoverTarget(root, 'modules/client');
  assert.notEqual(next.checks[0]?.hash, child.checks[0]?.hash);
  await write('modules/package.json', JSON.stringify({ packageManager: 'npm@11.0.0' }));
  assert.equal((await discoverTarget(root, 'modules/client')).manager, 'npm');
});
test('quality · checked private inputs and read/write boundaries stay outside snapshot and patch', async (t) => {
  const { root, write, directory } = await fixture(t);
  await write('another.json', '{"password":"temporary-example-123"}');
  await write('.env.local', 'DEMO_KEY=private');
  await write('src/private.key', 'ignored');
  await write('src/x.ts', 'export const answer = 2;');
  await write('src/production.json', '{"a":1}');
  await write('scripts/perf.ts', 'console.log(0)');
  const base = path.join(directory, 'copy');
  const initial = await copyBaseline(root, base);
  assert.ok(initial.has('src/x.ts'));
  for (const f of ['.env.local', 'another.json', 'src/private.key', 'src/production.json'])
    assert.ok(!initial.has(f));
  await assert.rejects(copyBaseline(root, base));
  await assert.rejects(copyBaseline(root, path.join(root, 'nested')));
  const link = path.join(base, 'alias');
  await fs.symlink(root, link, process.platform === 'win32' ? 'junction' : 'dir');
  assert.equal(candidateReadAllowed(base, 'main.ts'), true);
  for (const name of [
    'alias/main.ts',
    '../main.ts',
    'one/../other',
    'folder/.git/HEAD',
    'nested/node_modules/pkg/x.ts',
    'unit.mjs',
    'package.json',
    'pnpm-lock.yaml',
    'scripts/perf.ts',
    'new/.hidden/file.ts',
    'src/file.ts:ads',
    'new/CON.txt',
    'new/secret.json',
  ])
    assert.equal(candidateWriteAllowed(base, name), false, name);
  assert.equal(candidateWriteAllowed(base, 'src/new.ts'), true);
  assert.equal(candidateWriteAllowed(base, 'tests/new.test.ts', { allowTests: true }), true);
  assert.equal(candidateReadAllowed(base, 'alias/main.ts'), false);
  await assert.rejects(localPath(base, 'alias/main.ts'));
  await fs.writeFile(path.join(base, 'main.ts'), 'const password = "private-example-123";\n');
  const diff = await diffCopy(initial, base);
  assert.ok(diff.partial);
  assert.ok(diff.changed.includes('main.ts'));
  assert.doesNotMatch(diff.patch, /private-example/);
  const abort = new AbortController();
  abort.abort();
  await assert.rejects(diffCopy(initial, base, abort.signal));
  await assert.rejects(copyBaseline(root, path.join(directory, 'cancelled'), abort.signal));
});
test('quality · scripts with unknown or empty test totals must never be counted as verified', () => {
  const result = (output: string, code = 0) =>
    checkOutcome({ output, code, timeout: false, ms: 8, truncated: false }, 'test');
  assert.equal(result('Test Files  5 passed (5)\n Tests  12 passed | 2 skipped (14)').passed, 12);
  assert.equal(result('Tests: 2 failed, 3 passed, 5 total').valid, false);
  assert.equal(result('Test Files 2 passed (2)\n Tests 4 skipped (4)').valid, false);
  assert.equal(result('> node sample.js\nNo test files found').valid, false);
  assert.equal(result('ℹ tests 12\nℹ pass 12\nℹ fail 0').valid, true);
  assert.equal(result('Tests 5 passed', 1).valid, false);
  assert.equal(result('all finished').valid, false);
  assert.doesNotMatch(safeText("BUILD_TOKEN='alpha-example-secret'"), /alpha-example-secret/);
});
test('quality · verification becomes stale when sources move on or a script edits them', async (t) => {
  const { root, run, write } = await fixture(t);
  const selection = await discoverTarget(root, '.');
  const check = async (script: string) =>
    run('verify', { script, hash: selection.checks.find((v) => v.id === script)!.hash });
  const report = await check('test');
  assert.equal(report.status, 'done', report.text);
  assert.equal(await verificationFreshness(root, report), 'current');
  await write('main.ts', 'export const count = 3;\n');
  assert.equal(await verificationFreshness(root, report), 'stale');
  const second = await check('check');
  assert.equal(second.status, 'attention', second.text);
  assert.equal(await verificationFreshness(root, second), 'stale');
  assert.equal(await verificationFreshness(root, { ...report, version: undefined }), 'unknown');
});
test('quality · a staged review excludes modifications from other scopes and a file patch is preview-only', async (t) => {
  const { root, write, git, run, svc, id } = await fixture(t);
  git('init', '--quiet');
  git('add', 'main.ts');
  const before = await reviewDiff(root, true);
  assert.ok(before.diff);
  assert.ok(!before.partial);
  await write('main.ts', 'export const count = 2;\n');
  const current = await reviewDiff(root, false);
  assert.ok(current.untracked.includes('runner.mjs'));
  const staged = await reviewDiff(root, true);
  assert.ok(!staged.diff.includes('count = 2'));
  assert.equal(before.key, staged.key);
  await write('nested/module.ts', 'export const msg="hi";\n');
  git('add', 'nested/module.ts');
  const outside = await reviewDiff(path.join(root, 'nested'), true);
  assert.ok(outside.partial);
  assert.ok(outside.notes.some((n) => n.includes('以外')));
  const report = await run('review', { scope: 'working' });
  const file = report.files.find((v) => v.name.endsWith('.patch') && v.label.includes('main.ts'));
  assert.ok(file, JSON.stringify(report.files));
  const reverse = await fs.readFile((await svc.engine.asset(id, report.id, file.name)).path, 'utf8');
  const changed = await fs.readFile(path.join(root, 'main.ts'), 'utf8');
  assert.equal(changed, 'export const count = 2;\n');
  assert.equal(applyPatch(changed, reverse), 'export const count = 1;\n');
  await write('.env.example', 'API_KEY=sample-should-not-leak\n');
  const filtered = await reviewDiff(root, false);
  assert.ok(filtered.partial);
  assert.doesNotMatch(filtered.diff, /sample-should-not/);
  const secret =
    'diff --git a/test.ts b/test.ts\n--- a/test.ts\n+++ b/test.ts\n@@ -1 +1 @@\n-old\n+const token="sample-token-123";\n';
  assert.doesNotMatch(publicDiff(secret), /sample-token-123/);
  assert.equal(await reversePreview(root, secret, 'working', new AbortController().signal), undefined);
});
test('quality · host hunk preview requires exact current lines and rejects any uncovered part', async (t) => {
  const { root, write, run, id, svc } = await fixture(t);
  await write('main.ts', 'a\nb\nc\n');
  const gateway = {
    summary: () => ({ cwd: root, files: [{ path: 'main.ts', added: 1, deleted: 1 }], total: 1, turn: 7 }),
    diff: async () => ({
      kind: 'text',
      before: true,
      after: true,
      hunks: [{ oldStart: 1, newStart: 1, oldLines: 3, newLines: 3, lines: [' a', '-old', '+b', ' c'] }],
    }),
  };
  const host = new EngineeringHost(svc, { get: (key) => (key === 'workspaceChanges' ? gateway : undefined) });
  svc.engine.host = host;
  const turn = {
    session: 'fixture',
    seq: 18,
    turn: 7,
    files: gateway.summary().files,
    total: 1,
    key: hash('turn'),
    partial: false,
    at: Date.now(),
  };
  svc.engine.recordTurn(id, turn);
  const report = await run('review', { scope: 'turn', seq: 18, session: 'fixture' });
  assert.ok(
    report.files.some((f) => f.name.endsWith('.patch')),
    report.text,
  );
  await write('main.ts', 'prefix\na\nb\nc\n');
  const stale = await run('review', { scope: 'turn', seq: 18, session: 'fixture' });
  assert.ok(stale.files.every((f) => !f.name.endsWith('.patch')));
  svc.engine.recordTurn(id, { ...turn, seq: 19, partial: true });
  const incomplete = await run('review', { scope: 'turn', seq: 19, session: 'fixture' });
  assert.equal(incomplete.status, 'attention');
  assert.ok(incomplete.files.every((f) => !f.name.endsWith('.patch')));
});
test('quality · changing a benchmark entry disqualifies only the affected variant', async (t) => {
  let host: EngineeringHost;
  const dirs = new Map<string, string>();
  const channel: Channel = {
    info: () => ({ connected: true }),
    create: async (cwd) => {
      const sid = randomUUID();
      dirs.set(sid, cwd);
      return sid;
    },
    cancel: async () => {},
    send: async (sid) => {
      const candidate = dirs.get(sid)!;
      if (path.basename(candidate) === 'variant-1')
        await fs.writeFile(path.join(candidate, 'runner.mjs'), 'throw new Error("changed benchmark");\n');
      await fs.writeFile(path.join(candidate, 'main.ts'), 'export const count=42;\n');
      host.event(sid, 'assistant/message', { message: { content: [{ type: 'text', text: '交付' }] } });
      host.event(sid, 'turn/end', { reason: { kind: 'completed' } });
    },
  };
  const { svc, root, run } = await fixture(t, channel);
  host = new EngineeringHost(svc, { get: (key) => (key === 'tools' ? { guard: () => () => {} } : undefined) });
  svc.engine.host = host;
  const selection = await discoverTarget(root, '.');
  const report = await run('compare', {
    goal: '比较本机执行',
    ideas: '第一条路线\n第二条路线',
    script: 'bench',
    signature: selection.signature,
  });
  assert.equal(report.status, 'attention', report.text);
  assert.equal(report.options?.[0]?.passed, false);
  assert.equal(report.options?.[0]?.time, undefined);
  assert.equal(report.options?.[1]?.passed, true);
  assert.equal(await fs.readFile(path.join(root, 'main.ts'), 'utf8'), 'export const count = 1;\n');
  assert.ok(!report.files.some((file) => file.name.includes('option-1-run')));
});
test('quality · process cancellation and timeouts settle before child side effects', async (t) => {
  const { root } = await fixture(t);
  const body = 'setTimeout(()=>{require("node:fs").writeFileSync("orphan.txt","leak")},1500);';
  const controller = new AbortController();
  const started = runProcess(process.execPath, ['-e', body], root, controller.signal, 15000);
  const timer = setTimeout(() => controller.abort(), 250);
  await assert.rejects(started, /取消/);
  clearTimeout(timer);
  const outcome = await runProcess(process.execPath, ['-e', body], root, new AbortController().signal, 220);
  assert.equal(outcome.timeout, true);
  await delay(1600);
  await assert.rejects(fs.access(path.join(root, 'orphan.txt')));
});
test(
  'quality · browser restricts redirects, sensitive fields and narrow layout evidence',
  { skip: process.env.TRACEWAY_TEST_BROWSER !== '1' },
  async (t) => {
    const { run } = await fixture(t);
    assert.throws(() => parseSteps('等待 8000'));
    assert.throws(() => parseSteps('输入 密码 = hidden'));
    let remote = 0;
    const other = createServer((_, res) => {
      remote++;
      res.end('unexpected');
    });
    await new Promise<void>((res) => other.listen(0, '127.0.0.1', res));
    const second = other.address();
    assert.ok(second && typeof second === 'object');
    const primary = createServer((req, res) => {
      if (req.url === '/external') {
        res.writeHead(302, { location: 'http://127.0.0.1:' + second.port + '/secret' });
        res.end();
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/html;charset=utf-8' });
      res.end(
        '<meta name="viewport" content="width=device-width"><p>示例页面</p><button onclick="document.querySelector(\'p\').textContent=\'已完成\'">下一步</button><img src="/external">',
      );
    });
    await new Promise<void>((res) => primary.listen(0, '127.0.0.1', res));
    const first = primary.address();
    assert.ok(first && typeof first === 'object');
    t.after(() => {
      primary.closeAllConnections();
      other.closeAllConnections();
      primary.close();
      other.close();
    });
    const report = await run('journey', {
      url: 'http://127.0.0.1:' + first.port + '/',
      mobile: true,
      steps: '点击 下一步\n出现 已完成',
    });
    assert.equal(remote, 0);
    assert.equal(report.status, 'attention', report.text);
    assert.equal(report.files.filter((v) => v.name.endsWith('.png')).length, 2, report.text);
    assert.equal(report.table?.rows.filter((v) => v[1] === '已完成' && v[2] === '完成').length, 2);
  },
);
test('quality · incomplete snapshot returns unknown rather than passing by accident', async (t) => {
  const { root, write } = await fixture(t);
  await write(Array.from({ length: 18 }, (_, i) => 'd' + i).join('/') + '/item.ts', 'export default 0;\n');
  assert.equal(await fingerprint(root), '');
});
