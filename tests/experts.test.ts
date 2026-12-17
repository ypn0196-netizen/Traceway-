import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { Traceway } from '../src/server/service';
import { EngineeringHost } from '../src/server/engineering/host';
import { expertPlan, classifyWork } from '../src/shared/experts';
import { defaultFlow, type FlowStep, type FlowSpec } from '../src/shared/flow';
import { type Fields, type Report } from '../src/shared/engineering';
import type { Channel } from '../src/server/team';
import type { Host } from '../src/server/plugin';

async function setup(
  t: TestContext,
  failure = '',
  hang = false,
  options: {
    beforeComplete?: (key: string) => Promise<void>;
    writerKey?: string;
  } = {},
) {
  const outer = await fs.mkdtemp(join(tmpdir(), 'tw-experts-')),
    root = join(outer, 'work');
  await fs.mkdir(root);
  await fs.writeFile(join(root, 'sample.ts'), 'export const main=42;\n');
  await fs.writeFile(join(root, 'notes.md'), 'Only this project uses tiles.');
  await fs.writeFile(join(root, '.env'), 'HIDDEN=Not for export');
  const seen: string[] = [],
    prompts = new Map<string, string>(),
    dirs = new Map<string, string>(),
    models: string[] = [],
    readonly = new Set<string>(),
    cancelled = new Set<string>();
  const catalog = ['light', 'strong'];
  const workingDirectories = new Map<string, string>();
  let host: EngineeringHost,
    active = 0,
    max = 0;
  let guard: (arg: {
    name: string;
    arguments?: Record<string, string>;
    agent: { session: { id: string } };
  }) => string | undefined = () => undefined;
  const channel: Channel = {
    info: () => ({ connected: true, model: 'fixture' }),
    create: async (cwd) => {
      const id = randomUUID();
      dirs.set(id, cwd);
      return id;
    },
    cancel: async (id) => {
      cancelled.add(id);
    },
    send: async (id, prompt) => {
      const key = /^寻迹专家小组 · .+? \[(\w+)\]/.exec(prompt)?.[1];
      assert.ok(key);
      const dir = dirs.get(id)!;
      workingDirectories.set(key, dir);
      seen.push(key);
      prompts.set(key, prompt);
      active++;
      max = Math.max(active, max);
      if (hang) return;
      await options.beforeComplete?.(key);
      await delay(24);
      const can = (name: string, file_path: string) =>
        guard({ name, arguments: { file_path }, agent: { session: { id } } });
      assert.ok(can('pwsh', ''));
      assert.ok(can('read', '.env'));
      assert.ok(can('read', '../private.txt'));
      assert.equal(can('read', 'sample.ts'), undefined);
      if (key === (options.writerKey ?? 'developer')) {
        assert.notEqual(dir, root);
        assert.equal(can('edit', 'sample.ts'), undefined);
        assert.ok(can('edit', join(root, 'sample.ts')));
        assert.ok(can('write', 'package.json'));
        assert.equal(can('write', 'sample.test.ts'), undefined);
        await fs.writeFile(join(dir, 'sample.ts'), 'export const main=43;\n');
        await fs.writeFile(join(dir, 'sample.test.ts'), 'export const expected=43;\n');
      } else {
        assert.ok(can('write', 'sample.ts'));
        assert.ok(readonly.has(id));
      }
      active--;
      host.event(id, 'assistant/message', {
        message: {
          content: [
            { type: 'reasoning', text: 'not public' },
            { type: 'text', text: (failure === key ? '[TW:BLOCKED] ' : '') + 'result-' + key },
          ],
        },
      });
      host.event(id, 'turn/end', { reason: { kind: 'completed' } });
    },
  };
  const service = new Traceway({
    port: 0,
    home: join(outer, 'local'),
    root,
    channel,
    assets: process.cwd(),
    demo: false,
  });
  await service.start();
  const services: Record<string, unknown> = {
    tools: {
      guard: (fn: typeof guard) => {
        guard = fn;
        return () => {};
      },
    },
    permissionPresets: {
      names: ['read-only'],
      setPreset: (v: { sessionId: string }) => readonly.add(v.sessionId),
    },
    agents: { get: () => ({ model: { select: (o: { model: string }) => models.push(o.model) } }) },
    modelController: {
      catalog: async () => ({ groups: [{ id: 'fixture', models: catalog.map((id) => ({ id })) }] }),
    },
  };
  const ctx: Host = { get: (key) => services[key] };
  host = new EngineeringHost(service, ctx);
  service.engine.host = host;
  const api = service.engine,
    project = service.defaultProject;
  const run = async (fields: Fields, req: string = randomUUID()) =>
    api.start(project, 'teamwork', { session: 'origin', ...fields }, req);
  const wait = async (r: Report) => {
    for (let i = 0; i < 240 && r.status === 'running'; i++) await delay(20);
    assert.notEqual(r.status, 'running');
    return r;
  };
  const finish = async (fields: Fields, req?: string) => wait(await run(fields, req));
  const contents = async (r: Report, name: string) =>
    fs.readFile((await api.asset(project, r.id, name)).path, 'utf8');
  t.after(async () => {
    await service.stop();
    await fs.rm(outer, { recursive: true, force: true, maxRetries: 3 });
  });
  return {
    run,
    wait,
    finish,
    contents,
    api,
    root,
    project,
    seen,
    prompts,
    dirs,
    models,
    readonly,
    cancelled,
    workingDirectories,
    catalog,
    max: () => max,
    host,
  };
}
test('automatic expert selection prefers a requested read-only plan or review', () => {
  assert.equal(classifyWork('请为产品撰写一篇更新说明', 'auto'), 'writing');
  assert.equal(classifyWork('先分析如何实现登录，不要改代码', 'auto'), 'planning');
  assert.equal(classifyWork('审查本次代码改动', 'auto'), 'review');
  assert.equal(classifyWork('修复搜索输入异常', 'auto'), 'development');
  assert.equal(classifyWork('做什么比较好', 'auto'), 'planning');
  assert.equal(classifyWork('实现组件', 'writing'), 'writing');
  assert.equal(expertPlan({ mode: 'development' }).all.filter((x) => x.writes).length, 1);
});
test('writing team previews offline, runs experts concurrently and hands only relevant material to the final editor', async (t) => {
  const x = await setup(t),
    f = { goal: '写一篇团队使用说明', mode: 'auto', material: '请严格核对资料', paths: 'notes.md' };
  await x.api.configure(x.project, {
    action: 'settings',
    routing: true,
    light: 'fixture/light',
    strong: 'fixture/strong',
  });
  const plan = await x.finish(f);
  assert.equal(plan.status, 'done', plan.text);
  assert.equal(plan.proposed, 'confirm-team');
  assert.equal(x.dirs.size, 0);
  assert.equal(plan.replay?.material, undefined);
  assert.equal(plan.plan?.estimatedCalls, 5);
  const request = randomUUID(),
    confirmed = { ...f, dispatch: true, planHash: plan.version! };
  const r = await x.finish(confirmed, request);
  assert.equal(r.status, 'done', r.text);
  assert.equal(x.dirs.size, 5);
  assert.equal(x.readonly.size, 5);
  assert.equal(x.max(), 2);
  assert.ok(x.models.includes('light') && x.models.includes('strong'));
  assert.match(x.prompts.get('author')!, /result-editor/);
  assert.match(x.prompts.get('author')!, /result-researcher/);
  assert.ok(x.prompts.get('final')!.includes('result-critic'));
  assert.equal((await x.contents(r, 'final-article.md')).trim(), 'result-final');
  assert.doesNotMatch(JSON.stringify(r), /not public/);
  assert.equal((await x.finish(confirmed, request)).id, r.id);
  assert.equal((await x.finish(confirmed)).status, 'failed');
  assert.equal(x.dirs.size, 5);
});
test('development keeps a single writer in its own copy and both reviewers see actual changes', async (t) => {
  const x = await setup(t),
    f = { goal: '修复示例组件', mode: 'auto' };
  const plan = await x.finish(f);
  const r = await x.finish({ ...f, dispatch: true, planHash: plan.version! });
  assert.equal(r.status, 'done', r.text);
  assert.equal(x.max(), 2);
  assert.equal(x.dirs.size, 5);
  assert.equal(x.readonly.size, 4);
  assert.equal(await fs.readFile(join(x.root, 'sample.ts'), 'utf8'), 'export const main=42;\n');
  assert.ok((await x.contents(r, 'implementation.patch')).includes('main=43'));
  for (const k of ['inspector', 'verifier']) assert.match(x.prompts.get(k)!, /main=43/);
});
test('material or plan changes invalidate confirmation before any session starts', async (t) => {
  const x = await setup(t),
    f = { goal: '写一份产品说明', paths: 'notes.md' };
  const p = await x.finish(f);
  const call = { ...f, dispatch: true, planHash: p.version! };
  assert.equal((await x.finish({ ...call, goal: '开发另一个项目' })).status, 'failed');
  await fs.writeFile(join(x.root, 'notes.md'), 'changed');
  assert.equal((await x.finish(call)).status, 'failed');
  assert.equal((await x.finish({ ...f, paths: '.env' })).status, 'failed');
  assert.equal(x.dirs.size, 0);
});
test('one blocked role preserves independent results and stops dependent roles', async (t) => {
  const x = await setup(t, 'researcher'),
    f = { goal: '写一篇更新说明' };
  const p = await x.finish(f);
  const r = await x.finish({ ...f, dispatch: true, planHash: p.version! });
  assert.equal(r.status, 'attention');
  assert.deepEqual(x.seen.sort(), ['editor', 'researcher']);
  assert.match(await x.contents(r, 'partial-delivery.md'), /result-editor/);
  assert.equal(r.options?.find((o) => o.label === '主笔')?.status, '等待处理');
});
test('cancellation stops the selected parallel sessions only', async (t) => {
  const x = await setup(t, '', true),
    f = { goal: '只审查代码性能', mode: 'review' };
  const p = await x.finish(f);
  const r = await x.run({ ...f, dispatch: true, planHash: p.version! });
  for (let i = 0; i < 150 && x.dirs.size < 3; i++) await delay(15);
  assert.equal(x.dirs.size, 3);
  await x.api.api(x.project, 'stop', { id: r.id }, new URLSearchParams());
  assert.equal((await x.wait(r)).status, 'cancelled');
  assert.equal(x.cancelled.size, 3);
  assert.equal(
    r.options?.every((item) => item.status === '已取消'),
    true,
  );
});

function node(key: string, needs: string[] = []): FlowStep {
  return { template: 'custom', key, name: key, role: key, goal: '核对输入资料。', tier: 'light', needs };
}
function fieldsFor(flow: FlowSpec): Fields {
  return { goal: flow.goal, acceptance: flow.acceptance, mode: flow.mode, workflow: JSON.stringify(flow) };
}

test('ready descendants run during unrelated work, with at most three sessions and every sink delivered', async (t) => {
  let release!: () => void;
  const slow = new Promise<void>((resolve) => {
    release = resolve;
  });
  const x = await setup(t, '', false, {
    beforeComplete: async (key) => {
      if (key === 'slow') await slow;
    },
  });
  const flow = {
    ...defaultFlow('writing', '写出清单'),
    nodes: [node('slow'), node('fast'), node('third'), node('child', ['fast']), node('fourth')],
  };
  const f = fieldsFor(flow);
  const preview = await x.finish(f);
  assert.deepEqual(preview.plan?.flow, flow);
  assert.deepEqual(
    preview.options?.map((item) => item.nodeKey),
    flow.nodes.map((n) => n.key),
  );
  const report = await x.run({ ...f, dispatch: true, planHash: preview.version! });
  try {
    for (let i = 0; i < 100 && !x.seen.includes('child'); i++) await delay(10);
    assert.ok(x.seen.includes('child'), 'child should only wait for fast');
  } finally {
    release();
    await x.wait(report);
  }
  assert.equal(report.status, 'done', report.text);
  assert.equal(x.max(), 3);
  assert.equal(new Set(x.seen).size, x.seen.length);
  assert.match(x.prompts.get('child')!, /result-fast/);
  assert.doesNotMatch(x.prompts.get('child')!, /result-(slow|third|fourth)/);
  const article = await x.contents(report, 'final-article.md');
  for (const key of ['slow', 'third', 'child', 'fourth']) assert.ok(article.includes('result-' + key));
  assert.doesNotMatch(article, /result-fast/);
});

for (const saturated of [false, true]) {
  test(
    'blocked descendants become visible while the other predecessor is running ' +
      (saturated ? '(three occupied slots)' : '(no replacement sessions)'),
    async (t) => {
      let release!: () => void;
      const slow = new Promise<void>((resolve) => {
        release = resolve;
      });
      const x = await setup(t, 'failed', false, {
        beforeComplete: async (key) => {
          if (key !== 'failed') await slow;
        },
      });
      const f = fieldsFor({
        ...defaultFlow('planning', '检查分工状态'),
        nodes: [
          node('tail', ['merge']),
          node('failed'),
          node('slow'),
          ...(saturated ? [node('third'), node('fourth')] : []),
          node('merge', ['failed', 'slow']),
        ],
      });
      const plan = await x.finish(f);
      const report = await x.run({ ...f, dispatch: true, planHash: plan.version! });
      const option = (key: string) => report.options?.find((item) => item.nodeKey === key);
      try {
        for (let i = 0; i < 150 && option('tail')?.passed !== false; i++) await delay(10);
        assert.equal(report.status, 'running');
        assert.equal(option('slow')?.status, '执行中');
        assert.equal(option('merge')?.status, '等待处理');
        assert.match(option('merge')!.summary, /failed/);
        assert.doesNotMatch(option('merge')!.summary, /slow/);
        assert.equal(option('tail')?.status, '等待处理');
        assert.equal(option('tail')?.passed, false);
      } finally {
        release();
        await x.wait(report);
      }
      assert.equal(report.status, 'attention');
      assert.deepEqual(x.seen.sort(), saturated ? ['failed', 'fourth', 'slow', 'third'] : ['failed', 'slow']);
    },
  );
}

test('confirmation binds editable nodes, edges and selections before any session starts', async (t) => {
  const x = await setup(t);
  const flow = { ...defaultFlow('planning', '给出清单'), nodes: [node('a'), node('b', ['a'])] };
  const preview = await x.finish(fieldsFor(flow));
  for (const changed of [
    { role: '校对人员' },
    { key: 'c' },
    { template: 'editor' },
    { name: '再检查' },
    { goal: '改写简报' },
    { needs: [] },
    { tier: 'strong' as const },
    { model: 'fixture/light' },
    { position: { x: 30, y: 20 } },
  ]) {
    const modified = { ...flow, nodes: [flow.nodes[0]!, { ...flow.nodes[1]!, ...changed }] };
    const rejected = await x.finish({ ...fieldsFor(modified), dispatch: true, planHash: preview.version! });
    assert.equal(rejected.status, 'failed');
    assert.match(rejected.text, /重新预览/);
  }
  assert.equal(x.dirs.size, 0);
});

test('unavailable explicit model blocks only that node and its descendants', async (t) => {
  const x = await setup(t);
  const flow = {
    ...defaultFlow('review', '检查草稿'),
    nodes: [
      { ...node('audit'), model: 'fixture/strong' },
      node('follow', ['audit']),
      { ...node('sibling'), model: 'fixture/light' },
    ],
  };
  const f = fieldsFor(flow),
    preview = await x.finish(f);
  await x.host.models(true);
  x.catalog.splice(x.catalog.indexOf('strong'), 1);
  const r = await x.finish({ ...f, dispatch: true, planHash: preview.version! });
  assert.equal(r.status, 'attention');
  assert.deepEqual(x.seen, ['sibling']);
  assert.deepEqual(x.models, ['light']);
  assert.match(r.options!.find((item) => item.nodeKey === 'audit')!.summary, /模型已不可用/);
  assert.match(await x.contents(r, 'partial-delivery.md'), /result-sibling/);
});

test('writer authority and copy visibility follow templates and ancestry even when keys are renamed', async (t) => {
  const x = await setup(t, '', false, { writerKey: 'implement' });
  const flow = {
    ...defaultFlow('development', '修改组件'),
    nodes: [
      { ...node('implement'), template: 'developer' },
      node('developer'),
      node('reviewer', ['implement']),
      node('editor', ['reviewer']),
    ],
  };
  const f = fieldsFor(flow),
    p = await x.finish(f);
  const r = await x.finish({ ...f, dispatch: true, planHash: p.version! });
  assert.equal(r.status, 'done', r.text);
  const copy = x.workingDirectories.get('implement');
  assert.notEqual(copy, x.root);
  assert.equal(x.workingDirectories.get('developer'), x.root);
  assert.equal(x.workingDirectories.get('reviewer'), copy);
  assert.equal(x.workingDirectories.get('editor'), copy);
  assert.match(x.prompts.get('reviewer')!, /main=43/);
  assert.equal(x.readonly.size, 3);
});
test('turn status is matched on the immutable source session and turn, not the independent reviewer', async (t) => {
  const x = await setup(t);
  x.api.recordTurn(x.project, {
    key: 'sample',
    seq: 7,
    session: 'origin',
    at: Date.now(),
    turn: 1,
    files: [{ path: 'sample.ts', added: 1, deleted: 0 }],
    total: 1,
    partial: false,
  });
  const r = await x.wait(
    await x.api.start(x.project, 'review', { scope: 'working', session: 'origin', seq: 7 }, randomUUID()),
  );
  r.session = 'other';
  assert.equal(x.api.turnStatus('origin', 7).reportId, r.id);
  assert.deepEqual(x.api.turnStatus('other', 7), {});
  assert.deepEqual(x.api.turnStatus('origin', 9), {});
});
