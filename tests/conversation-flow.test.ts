import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, rm, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { DshProjects, projectKey, type HostRow, type HostSpace } from '../src/server/dsh';
import { Traceway } from '../src/server/service';
import { EngineeringHost } from '../src/server/engineering/host';
import { conversationTools } from '../src/server/conversation-tools';
import { registerCompanion, type WebOwner } from '../src/server/dsh-web';
import { defaultFlow, type FlowSpec, type FlowStep } from '../src/shared/flow';
import { chatIntent, composerSuggestion, requestedPage } from '../src/shared/conversation';
import { newestUserMessage } from '../src/server/conversation';
import { resolveModels } from '../src/server/conversation-flow';
import { lineFor } from '../src/shared/conversation';
import { defaults } from '../src/shared/engineering';
import type { ChatPlan, ConversationView } from '../src/shared/conversation';

function signal() {
  let fire!: () => void;
  const wait = new Promise<void>((resolve) => {
    fire = resolve;
  });
  return { fire, wait };
}

test('a single chat request can create a customized graph while invalid follow-ups preserve the pending draft', async (t) => {
  const f = await fixture(t);
  const initial = await f.invoke('traceway_canvas', {
    action: 'plan',
    mode: 'writing',
    goal: '帮我准备一份新手指南',
    changes: [
      { op: 'update', key: 'researcher', needs: ['editor'] },
      {
        op: 'add',
        key: 'check_dates',
        role: '日期核对员',
        name: '核对日期',
        goal: '核对文章里的日期',
        needs: ['author'],
      },
      { op: 'update', key: 'final', needs: ['author', 'check_dates', 'critic'] },
    ],
  });
  assert.match(initial, /仅生成预览/);
  const view = await f.view();
  const plan = view.plan!;
  assert.equal(plan.flow.nodes.length, 6);
  assert.equal(plan.flow.nodes.at(-1)?.template, 'custom');
  assert.deepEqual(plan.flow.nodes.find((n) => n.key === 'final')?.needs, ['author', 'check_dates', 'critic']);
  assert.equal(f.sent.length, 0);
  for (const op of [
    { op: 'update', key: 'author', needs: ['final'] },
    { op: 'update', key: 'editor', needs: ['missing'] },
    { op: 'add', key: 'extra', goal: 'danger', role: '测试员', writes: true },
    { op: 'add', key: 'extra', goal: '核对', role: '测试员', needs: 'author' },
    { op: 'update', key: 'editor', tier: 'untrusted' },
    { op: 'update', key: 'editor', model: 'unavailable/provider' },
  ]) {
    assert.match(
      await f.invoke('traceway_canvas', { action: 'edit', planId: plan.id, changes: [op] }),
      /^寻迹 · /,
    );
    assert.deepEqual((await f.view()).plan, plan);
  }
  assert.equal(f.sent.length, 0);
  assert.match(lineFor(view), /确认/);
});

test('the native status line prioritizes live work and does not repeat superseded failures', () => {
  const view: ConversationView = {
    workspace: '项目',
    session: 'one',
    at: Date.now(),
    evidence: [],
    activities: [
      {
        kind: 'experts',
        id: 'old',
        title: '旧工作',
        updated: 1,
        label: '需核对',
        state: 'attention',
        location: '只读',
        actors: [{ name: '旧审查', label: '未通过', state: 'attention', duty: '核对文稿', detail: '旧的错误' }],
      },
      {
        kind: 'experts',
        id: 'new',
        title: '当前工作',
        updated: 2,
        label: '进行中',
        state: 'busy',
        location: '只读',
        actors: [{ name: '主笔', label: '进行中', state: 'busy', duty: '改稿' }],
      },
    ],
  };
  assert.match(lineFor(view), /主笔/);
  view.activities[1]!.state = 'done';
  view.activities[1]!.actors[0]!.state = 'done';
  assert.equal(lineFor(view), '');
  view.evidence = [
    { id: 'new', tool: 'verify', title: '单测', label: '已完成', at: 12, state: 'done', details: [] },
    { id: 'old', tool: 'verify', title: '单测', label: '旧的错误', at: 10, state: 'attention', details: [] },
  ];
  assert.equal(lineFor(view), '');
});

async function fixture(t: TestContext, desktop = false) {
  const base = await mkdtemp(join(tmpdir(), 'tw-chat-flow-'));
  const root = join(base, 'work'),
    other = join(base, 'other');
  await Promise.all([mkdir(root), mkdir(other)]);
  await writeFile(join(root, 'notes.md'), 'A fixture project.');
  const spaces: HostSpace[] = [
    { id: 'alpha', path: root, title: '协作项目', sessionIds: ['first', 'peer'] },
    { id: 'beta', path: other, title: '其他项目', sessionIds: ['outsider'] },
  ];
  const rows: HostRow[] = [
    { sessionId: 'first', cwd: root, updatedAt: 3 },
    { sessionId: 'peer', cwd: root, updatedAt: 2 },
    { sessionId: 'outsider', cwd: other, updatedAt: 1 },
  ];
  const catalog = [{ id: 'fast' }, { id: 'reasoner', reasoning: true }, { id: 'coder' }, { id: 'vision' }];
  let pause: (() => Promise<void>) | undefined;
  const selected = new Map<string, string>();
  const sent: { key: string; model?: string; prompt: string }[] = [];
  const services: Record<string, unknown> = {
    workspaceRegistry: { list: () => spaces, archivedSessionIds: [], pinnedSessionIds: [] },
    sessionController: { list: async () => ({ items: rows }) },
    tools: { guard: () => () => {} },
    agents: {
      get: (sid: string) => ({
        model: {
          select: ({ provider, model }: { provider: string; model: string }) =>
            selected.set(sid, provider + '/' + model),
        },
      }),
    },
    modelController: {
      catalog: async () => {
        const gate = pause;
        pause = undefined;
        if (gate) await gate();
        return {
          default: { provider: 'local', model: 'fast' },
          groups: [
            { id: 'local', models: catalog },
            { id: 'alternate', models: [{ id: 'reasoner', reasoning: true }] },
          ],
        };
      },
    },
    llm: {
      resolveModelInfo: async (_provider: string, model: string) => ({
        inputModalities: model === 'vision' ? ['text', 'image'] : ['text'],
      }),
    },
  };
  const native = new DshProjects(<T>(key: string) => services[key] as T);
  let host: EngineeringHost;
  const service = await new Traceway({
    home: join(base, 'state'),
    port: 0,
    assets: process.cwd(),
    dsh: true,
    native,
    demo: false,
    history: native.history(),
    channel: {
      info: () => ({ connected: true }),
      create: async () => randomUUID(),
      cancel: async () => {},
      send: async (sid, prompt) => {
        const key = /^寻迹专家小组 · .+ \[(\w+)\]/.exec(prompt)?.[1];
        assert.ok(key, 'expected an expert session prompt');
        sent.push({ key, model: selected.get(sid), prompt });
        host.event(sid, 'assistant/message', {
          message: {
            content: [
              { type: 'reasoning', text: 'hidden deliberation fixture' },
              { type: 'text', text: '交付-' + key },
            ],
          },
        });
        host.event(sid, 'turn/end', { reason: { kind: 'completed' } });
      },
    },
  }).start();
  host = new EngineeringHost(service, { get: (key) => services[key] });
  service.engine.host = host;
  let handler!: Parameters<WebOwner['register']>[0]['handler'];
  const release = registerCompanion(
    {
      register(route) {
        if (route.path === '/traceway/companion') handler = route.handler;
        return () => {};
      },
    },
    service,
    desktop,
  );
  const server = createServer((req, res) => {
    void handler(req, res, { principal: { kind: String(req.headers['x-fixture-principal'] || 'owner') } });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
  t.after(async () => {
    server.closeAllConnections();
    await new Promise<void>((done) => server.close(() => done()));
    release();
    await service.stop();
    await rm(base, { recursive: true, force: true, maxRetries: 3 });
  });
  const tools = conversationTools(Promise.resolve(service));
  const invoke = (name: string, args: Record<string, unknown>, session = 'first', cwd = root) =>
    tools.find((t) => t.name === name)!.execute(args, { agent: { session: { id: session, header: { cwd } } } });
  function request(
    session: string,
    action?: string,
    id = '',
    body?: unknown,
    headers: Record<string, string> = {},
    models = false,
  ) {
    const url = new URL('/traceway/companion', origin);
    url.search = new URLSearchParams({
      canvas: '1',
      session,
      id,
      ...(models ? { models: '1' } : {}),
    }).toString();
    return fetch(url, {
      method: action ? 'POST' : 'GET',
      headers: {
        ...(action
          ? {
              'x-traceway-action': action,
              'x-traceway-ui': '1',
              ...(!desktop ? { origin } : {}),
              'content-type': 'application/json',
            }
          : {}),
        ...headers,
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
  }
  const project = projectKey(root);
  async function save(flow: FlowSpec, expected = '') {
    const r = await request('first', 'save-flow', '', { project, expected, flow });
    const data = (await r.json()) as { plan: ChatPlan; error?: string };
    assert.equal(r.status, 200, data.error);
    return data.plan;
  }
  async function view(session = 'first', models = false): Promise<ConversationView> {
    const result = await request(session, undefined, '', undefined, {}, models);
    assert.equal(result.status, 200);
    return (await result.json()) as ConversationView;
  }
  return {
    root,
    other,
    project,
    service,
    catalog,
    sent,
    invoke,
    request,
    save,
    view,
    holdCatalog() {
      const entered = signal(),
        released = signal();
      pause = async () => {
        entered.fire();
        await released.wait;
      };
      return { entered: entered.wait, resume: released.fire };
    },
    moveSession() {
      rows[0]!.cwd = other;
      spaces[0]!.sessionIds = ['peer'];
      spaces[1]!.sessionIds = [...spaces[1]!.sessionIds, 'first'];
    },
  };
}

function task(key: string, extra: Partial<FlowStep> = {}): FlowStep {
  return {
    key,
    template: 'custom',
    role: '核对员',
    name: key,
    goal: '核对并说明结论。',
    needs: [],
    tier: 'light',
    ...extra,
  };
}

test('companion edits and chat changes share a session revision, and only one confirmation dispatches its exact graph', async (t) => {
  const f = await fixture(t);
  assert.match(
    await f.invoke('traceway_canvas', { action: 'plan', mode: 'writing', goal: '写一篇使用说明' }),
    /预览/,
  );
  const initial = (await f.view()).plan!;
  assert.equal(initial.executable, true);
  const flow: FlowSpec = {
    ...initial.flow,
    nodes: [task('source', { model: 'local/fast' }), task('summary', { model: 'local/reasoner' })],
  };
  const saved = await f.save(flow, initial.id);
  assert.notEqual(saved.id, initial.id);
  assert.equal((await f.request('first', 'launch-plan', initial.id)).status, 409);
  assert.equal(
    (await f.request('first', 'save-flow', '', { project: f.project, expected: initial.id, flow })).status,
    409,
  );
  for (const stale of [undefined, initial.id]) {
    const result = await f.invoke('traceway_canvas', {
      action: 'edit',
      planId: stale,
      changes: [{ op: 'remove', key: 'source' }],
    });
    assert.match(result, /预览已变化|版本/);
  }
  const read = JSON.parse(await f.invoke('traceway_chat', { section: 'flow' }));
  assert.equal(read.planId, saved.id);
  assert.deepEqual(
    read.nodes.map((n: { key: string; selectedModel: string }) => [n.key, n.selectedModel]),
    [
      ['source', 'local/fast'],
      ['summary', 'local/reasoner'],
    ],
  );
  await f.invoke('traceway_canvas', {
    action: 'edit',
    planId: read.planId,
    changes: [{ op: 'update', key: 'summary', needs: ['source'], model: 'alternate/reasoner' }],
  });
  const current = (await f.view()).plan!;
  assert.notEqual(current.id, saved.id);
  assert.deepEqual(current.flow.nodes[1]?.needs, ['source']);
  assert.equal(current.flow.nodes[1]?.model, 'alternate/reasoner');
  assert.equal((await f.request('first', 'launch-plan', saved.id)).status, 409);
  assert.equal((await f.view('peer')).plan, undefined);
  assert.equal((await f.request('peer', 'launch-plan', current.id)).status, 409);
  assert.equal(
    (await f.request('outsider', 'save-flow', '', { project: f.project, expected: '', flow })).status,
    409,
  );
  assert.match(await f.invoke('traceway_canvas', { action: 'launch-plan', planId: current.id }), /不支持/);
  assert.equal(f.sent.length, 0);
  const confirm = () => f.request('first', 'launch-plan', current.id);
  const responses = await Promise.all([confirm(), confirm(), confirm()]);
  assert.deepEqual(responses.map((r) => r.status).sort(), [200, 409, 409]);
  const { id } = (await responses.find((r) => r.ok)!.json()) as { id: string };
  const report = f.service.engine.forConversation(f.project, 'first').reports.find((r) => r.id === id)!;
  await f.service.engine.settle(report);
  assert.equal(report.status, 'done', report.text);
  assert.deepEqual(
    f.sent.map((r) => [r.key, r.model]),
    [
      ['source', 'local/fast'],
      ['summary', 'alternate/reasoner'],
    ],
  );
  assert.match(f.sent[1]!.prompt, /上游交付[\s\S]+交付-source/);
  assert.deepEqual(
    report.options?.map((r) => r.nodeKey),
    ['source', 'summary'],
  );
  const finished = await f.view();
  assert.equal(finished.plan, undefined);
  const activity = finished.activities.find((entry) => entry.id === id)!;
  assert.equal(activity.hasDelivery, true);
  const delivered = await f.service.canvas.delivery('first', id);
  assert.deepEqual(delivered.parts, [{ role: '核对员', text: '交付-summary' }]);
  await assert.rejects(f.service.canvas.delivery('peer', id), /没有可查看/);
  assert.match(await f.invoke('traceway_chat', { section: 'delivery' }), /交付-summary/);
  assert.doesNotMatch(await f.invoke('traceway_chat', { section: 'delivery' }, 'peer'), /交付-summary/);
  assert.deepEqual(
    activity.actors.map((actor) => [actor.key, actor.name, actor.state]),
    [
      ['source', '核对员', 'done'],
      ['summary', '核对员', 'done'],
    ],
  );
  assert.deepEqual(
    activity.flow?.nodes.map((n) => [n.key, n.model, n.needs]),
    [
      ['source', 'local/fast', []],
      ['summary', 'alternate/reasoner', ['source']],
    ],
  );
  assert.doesNotMatch(JSON.stringify(finished), /hidden deliberation fixture/);
  assert.equal(
    (await f.view('peer')).activities.some((a) => a.id === id),
    false,
  );
});

test('graph preview uses current providers, capabilities, per-project tiers and per-node overrides', async (t) => {
  const f = await fixture(t);
  assert.equal((await f.view()).models, undefined);
  const models = (await f.view('first', true)).models!;
  assert.ok(models.some((m) => m.id === 'local/vision' && m.vision));
  assert.ok(models.some((m) => m.id === 'local/fast' && m.preferred));
  const flow: FlowSpec = {
    ...defaultFlow('planning', '为项目制定计划'),
    nodes: [
      task('light'),
      task('deep', { tier: 'strong' }),
      task('code', { template: 'architect' }),
      task('visual', { goal: '核对截图并说明。' }),
      task('manual', { model: 'alternate/reasoner' }),
    ],
  };
  const preview = await f.save(flow);
  assert.deepEqual(
    preview.selections.map((s) => s.model),
    ['local/fast', 'local/reasoner', 'local/coder', 'local/vision', 'alternate/reasoner'],
  );
  await f.service.engine.configure(f.project, {
    action: 'settings',
    routing: true,
    light: 'local/coder',
    strong: 'alternate/reasoner',
  });
  const mapped = await f.save(flow, preview.id);
  assert.deepEqual(
    mapped.selections.map((s) => s.model),
    ['local/coder', 'alternate/reasoner', 'local/coder', 'local/coder', 'alternate/reasoner'],
  );
  assert.equal(mapped.flow.nodes[0]!.model, undefined);
  f.catalog.splice(
    f.catalog.findIndex((m) => m.id === 'coder'),
    1,
  );
  const invalid = await f.request('first', 'launch-plan', mapped.id);
  assert.equal(invalid.status, 409);
  assert.match(await invalid.text(), /模型/);
  assert.equal((await f.view()).plan?.id, mapped.id);
  assert.equal(f.sent.length, 0);
});

test('draft revisions and undo are temporary, isolated and reject malformed updates without advancing', async (t) => {
  const f = await fixture(t);
  const read = async (session = 'first') =>
    JSON.parse(await f.invoke('traceway_chat', { section: 'draft' }, session));
  const write = (args: Record<string, unknown>, session = 'first', cwd = f.root) =>
    f.invoke('traceway_canvas', args, session, cwd);
  assert.deepEqual(await read(), { revision: 0, text: '', title: '' });
  await write({ action: 'write', revision: 0, title: '交接', text: '初稿' });
  assert.equal((await read()).revision, 1);
  await write({ action: 'write', revision: 1, title: '交接', text: '初稿' });
  assert.equal((await read()).revision, 1);
  await write({ action: 'write', revision: 1, text: '已补充验收条件' });
  const revised = await read();
  assert.deepEqual(revised, { title: '交接', text: '已补充验收条件', revision: 2, canUndo: true });
  for (const invalid of [
    { action: 'write', revision: 1, text: '落后的改动' },
    { action: 'write', revision: 2, text: '   ' },
    { action: 'write', revision: 2, text: '\u0001\u0002' },
    { action: 'write', revision: 2, text: '------BEGIN PRIVATE KEY------' },
    { action: 'write', revision: 2, text: 'a'.repeat(10001) },
    { action: 'undo', revision: 0 },
  ]) {
    assert.match(await write(invalid), /^寻迹 · /);
    assert.deepEqual(await read(), revised);
  }
  assert.match(await write({ action: 'undo', revision: 2 }, 'first', f.other), /目录不一致/);
  assert.match(await write({ action: 'undo', revision: 2, session: 'first' }, 'peer'), /参数有误/);
  assert.equal((await read('peer')).revision, 0);
  assert.match(await write({ action: 'undo', revision: 2 }), /v3/);
  assert.deepEqual(await read(), { title: '交接', text: '初稿', revision: 3, canUndo: false });
  assert.match(await write({ action: 'undo', revision: 3 }), /没有可以恢复/);
  assert.deepEqual(await readdir(f.root), ['notes.md']);
  assert.equal(f.sent.length, 0);
  f.service.canvas.clear();
  assert.deepEqual(await read(), { revision: 0, text: '', title: '' });
});

test('disconnected hosts can preview a workflow without exposing any dispatchable selection', async (t) => {
  const f = await fixture(t);
  const host = f.service.engine.host;
  f.service.engine.host = undefined;
  try {
    const plan = await f.save({ ...defaultFlow('planning', '列出交付目标'), nodes: [task('plan')] });
    assert.equal(plan.executable, false);
    assert.equal(plan.selections[0]?.model, '');
    assert.deepEqual((await f.view('first', true)).models, []);
    assert.equal((await f.request('first', 'launch-plan', plan.id)).ok, false);
    assert.equal(f.sent.length, 0);
  } finally {
    f.service.engine.host = host;
  }
});

test('desktop bridge accepts owner-only canvas requests after Electron removes Origin and Sec-Fetch-Site', async (t) => {
  const f = await fixture(t, true);
  const saved = await f.save({ ...defaultFlow('writing', '桌面端原生聊天验证'), nodes: [task('editor')] });
  assert.equal(saved.executable, true);
  for (const headers of [
    { 'x-fixture-principal': 'guest' },
    { origin: 'http://external.invalid' },
    { 'sec-fetch-site': 'cross-site' },
    { 'x-traceway-ui': '0' },
  ] as Record<string, string>[]) {
    assert.equal((await f.request('first', 'launch-plan', saved.id, undefined, headers)).status, 403);
  }
  assert.equal(f.sent.length, 0);
  const started = await f.request('first', 'launch-plan', saved.id);
  assert.equal(started.status, 200);
  const report = f.service.engine.forConversation(f.project, 'first').reports[0]!;
  await f.service.engine.settle(report);
  assert.equal(report.status, 'done', report.text);
  assert.deepEqual(
    f.sent.map((s) => s.key),
    ['editor'],
  );
});

test('companion changes require the authenticated owner, same origin and an explicit UI request', async (t) => {
  const f = await fixture(t);
  const flow = defaultFlow('planning', '确定实施步骤');
  for (const headers of [
    { 'x-fixture-principal': 'viewer' },
    { origin: 'https://elsewhere.invalid' },
    { 'x-traceway-ui': '0' },
    { 'sec-fetch-site': 'cross-site' },
  ] as Record<string, string>[]) {
    const response = await f.request(
      'first',
      'save-flow',
      '',
      { project: f.project, expected: '', flow },
      headers,
    );
    assert.equal(response.status, 403);
  }
  assert.equal(
    (
      await f.request(
        'first',
        'save-flow',
        '',
        { project: f.project, expected: '', flow },
        { 'content-type': 'text/plain' },
      )
    ).status,
    415,
  );
  const unauthorized = { ...flow, nodes: [{ ...task('customWriter'), writes: true }] };
  assert.equal(
    (await f.request('first', 'save-flow', '', { project: f.project, expected: '', flow: unauthorized }))
      .status,
    400,
  );
  assert.equal((await f.view()).plan, undefined);
  assert.deepEqual(f.sent, []);
});

test('a project change during model refresh invalidates the owner confirmation before dispatch', async (t) => {
  const f = await fixture(t);
  const preview = await f.save({ ...defaultFlow('planning', '核对清单'), nodes: [task('editor')] });
  const hold = f.holdCatalog();
  const request = f.request('first', 'launch-plan', preview.id);
  await hold.entered;
  f.moveSession();
  hold.resume();
  const result = await request;
  assert.equal(result.status, 409);
  assert.deepEqual(f.sent, []);
});

test('a project change while an edited preview is being prepared prevents saving to the old session pocket', async (t) => {
  const f = await fixture(t);
  const initial = await f.save({ ...defaultFlow('planning', '确认目标'), nodes: [task('first')] });
  const hold = f.holdCatalog();
  const flow = { ...initial.flow, goal: '已改为复核结论' };
  const request = f.request('first', 'save-flow', '', { project: f.project, expected: initial.id, flow });
  await hold.entered;
  f.moveSession();
  hold.resume();
  const response = await request;
  assert.equal(response.status, 409);
  assert.equal((await f.view()).plan, undefined);
  assert.equal(f.sent.length, 0);
});

test('a catalog read that spans a project reassignment never returns the former project draft', async (t) => {
  const f = await fixture(t);
  const draft = '项目甲内部验收清单';
  await f.invoke('traceway_canvas', { action: 'write', revision: 0, text: draft });
  const hold = f.holdCatalog();
  const request = f.request('first', undefined, '', undefined, {}, true);
  await hold.entered;
  f.moveSession();
  hold.resume();
  const response = await request;
  assert.doesNotMatch(await response.text(), /项目甲内部验收清单/);
  assert.equal((await f.view()).draft, undefined);
});

test('live child activity is scoped to its parent and working directory and exposes only public action labels', async (t) => {
  const f = await fixture(t);
  const canvas = f.service.canvas;
  for (const [id, parentSession, cwd, label] of [
    ['a', 'first', f.root, '本会话校对'],
    ['b', 'peer', f.root, '邻近会话校对'],
    ['c', 'first', f.other, '其他项目校对'],
  ] as const) {
    const header = { parentSession, cwd, origin: 'subagent' };
    canvas.observe(id, header, 'subagent/descriptor', { label });
    canvas.observe(id, header, 'turn/start', { turn: 1 });
    canvas.observe(id, header, 'tool/call', {
      name: 'read',
      callId: 'call',
      arguments: { path: 'hidden-fixture-path' },
    });
    canvas.observe(id, header, 'assistant/message', {
      message: { content: [{ type: 'reasoning', text: 'hidden-fixture-thought' }] },
    });
  }
  const activity = (await f.view()).activities;
  assert.deepEqual(
    activity.flatMap((a) => a.actors.map((actor) => [actor.name, actor.duty])),
    [['本会话校对', '读取文件']],
  );
  assert.doesNotMatch(JSON.stringify(activity), /hidden-fixture|邻近会话|其他项目/);
});

test('saved coordinates and edges can be reopened without reviving the previous launch permission', async (t) => {
  const f = await fixture(t);
  const flow: FlowSpec = {
    mode: 'writing',
    goal: '一份会话交接',
    acceptance: '只给三句',
    nodes: [
      task('a', { position: { x: 44, y: -17 } }),
      task('b', { needs: ['a'], model: 'alternate/reasoner' }),
    ],
  };
  const saved = await f.save(flow);
  assert.equal(saved.executable, true);
  f.service.canvas.clear();
  const reopened = (await f.view()).plan!;
  assert.equal(reopened.executable, false);
  assert.equal(reopened.needsPreview, true);
  assert.deepEqual(reopened.flow, flow);
  assert.equal((await f.request('first', 'launch-plan', saved.id)).status, 409);
  assert.equal((await f.view('peer')).plan, undefined);
  const refreshed = await f.save(flow, reopened.id);
  assert.ok(refreshed.executable);
  assert.notEqual(refreshed.id, saved.id);
  assert.equal((await f.request('first', 'dismiss-plan', refreshed.id)).status, 200);
  f.service.canvas.clear();
  assert.equal((await f.view()).plan, undefined);
  assert.equal(f.sent.length, 0);
});

test('an extended model directory retains the preferred entry and an explicitly selected later model', async (t) => {
  const f = await fixture(t);
  f.catalog.unshift(...Array.from({ length: 145 }, (_, i) => ({ id: 'extra-' + i })));
  const models = (await f.view('first', true)).models!;
  assert.equal(models.find((m) => m.preferred)?.id, 'local/fast');
  assert.equal(models.length, 150);
  assert.equal(models[0]!.id, 'local/fast');
  const flow = {
    ...defaultFlow('writing', '大目录模型分配'),
    nodes: [task('a'), task('b', { model: 'alternate/reasoner' })],
  };
  const plan = await f.save(flow);
  assert.deepEqual(
    plan.selections.map((s) => s.model),
    ['local/fast', 'alternate/reasoner'],
  );
  assert.equal((await f.request('first', 'launch-plan', plan.id)).status, 200);
  const report = f.service.engine.forConversation(f.project, 'first').reports[0]!;
  await f.service.engine.settle(report);
  assert.equal(report.status, 'done', report.text);
  assert.ok(f.sent.some((s) => s.model === 'alternate/reasoner'));
  const sessionChoice = resolveModels(
    { ...flow, nodes: [task('a')] },
    models,
    defaults,
    'alternate / reasoner',
  );
  assert.equal(sessionChoice.selections[0]!.model, 'alternate/reasoner');
  const unknown = resolveModels(
    { ...flow, nodes: [task('a')] },
    models,
    defaults,
    'not-in-catalog / unavailable',
  );
  assert.equal(unknown.selections[0]!.model, '');
});

test('plain chat intent follows the newest user message and avoids replaying old references or mutating a user draft', () => {
  assert.equal(
    newestUserMessage([
      { source: { kind: 'user' }, content: [{ type: 'text', text: '打开画布' }] },
      {
        source: { kind: 'user' },
        content: [
          { type: 'text', text: '这次只讨论文案。' },
          { type: 'reasoning', text: 'private' },
        ],
      },
      { source: { kind: 'traceway-rules' }, content: [{ type: 'text', text: '收起画布' }] },
    ]),
    '这次只讨论文案。',
  );
  for (const sentence of ['谁在工作？', '这项任务到哪一步了？', '谁在等我？', '现在进展如何？'])
    assert.equal(chatIntent(sentence), 'progress', sentence);
  for (const sentence of [
    '把这两步改成串行',
    '让资料核对员等编辑完成后再做',
    '把审校节点改名为发布前审校',
    '给这个流程新增一个节点',
  ])
    assert.equal(chatIntent(sentence), 'flow', sentence);
  assert.equal(chatIntent('请给我今天的项目进展'), 'project');
  assert.equal(chatIntent('只看证据。'), 'evidence');
  assert.equal(chatIntent('写一份交接稿'), 'handoff');
  assert.equal(chatIntent('把专家最终稿给我。'), 'delivery');
  assert.equal(requestedPage('请打开流程画布'), 'progress');
  assert.equal(requestedPage('不要打开画布'), undefined);
  assert.equal(requestedPage('帮我收起右侧的画布'), 'hide');
  assert.equal(chatIntent('翻译「谁在工作」'), undefined);
  assert.equal(chatIntent('这是一个普通问题。'), undefined);
  assert.match(composerSuggestion('优化结算页'), /改善/);
  assert.equal(composerSuggestion('优化结算页，只改按钮的颜色。'), '');
  assert.equal(composerSuggestion('解释 #TW-001 的报错'), '');
});
