import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { mkdir, mkdtemp, rm, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import {
  DshProjects,
  projectKey,
  workspaceFor,
  type HostRow,
  type HostSpace,
  type Registry,
} from '../src/server/dsh';
import { Traceway, createTools } from '../src/server/plugin';
import { briefing } from '../src/server/briefing';

async function fixture(t: TestContext) {
  const base = await mkdtemp(join(tmpdir(), 'traceway-native-'));
  const root = join(base, 'store'),
    nested = join(root, 'child'),
    other = join(base, 'store-2'),
    home = join(base, 'data');
  await mkdir(nested, { recursive: true });
  await mkdir(other);
  await writeFile(join(root, 'Checkout.tsx'), 'export function Checkout() { return null; }');
  const spaces: HostSpace[] = [
    { id: 'shop', title: '支付', path: root, sessionIds: ['s1', 's2', 's3'] },
    { id: 'child', title: '另一个工作区', path: nested, sessionIds: ['sub'] },
    { id: 'other', title: '客户', path: other, sessionIds: ['other'] },
  ];
  const rows: HostRow[] = [
    ...['s1', 's2', 's3'].map((sessionId, i) => ({
      cwd: root,
      sessionId,
      updatedAt: 10 - i,
      projections: { values: { title: '会话 ' + i } },
    })),
    { cwd: nested, sessionId: 'sub', updatedAt: 9 },
    { cwd: other, sessionId: 'other', updatedAt: 8 },
    { cwd: root, sessionId: 'blank', updatedAt: 7, blank: true },
    { cwd: root, sessionId: 'side', origin: 'side', updatedAt: 6 },
    { cwd: root, sessionId: 'agent', origin: 'subagent', updatedAt: 5 },
  ];
  const calls: Record<string, unknown>[] = [];
  let reads = 0;
  const registry: Registry = { list: () => spaces, archivedSessionIds: ['s3'], pinnedSessionIds: ['s2'] };
  const services: Record<string, unknown> = {
    workspaceRegistry: registry,
    sessionController: {
      async list() {
        return { items: rows };
      },
      async page() {
        reads++;
        return {
          records: [
            {
              event: {
                seq: 1,
                time: 1,
                type: 'user/message',
                data: { source: { kind: 'user' }, content: [{ type: 'text', text: '用户需要核对付款结果' }] },
              },
            },
            {
              event: {
                seq: 2,
                time: 2,
                type: 'assistant/message',
                data: {
                  message: {
                    content: [
                      { type: 'reasoning', text: 'private' },
                      { type: 'text', text: '请确认单位' },
                    ],
                  },
                },
              },
            },
          ],
          hasMore: false,
        };
      },
      async create(o: Record<string, unknown>) {
        calls.push(o);
        return { sessionId: o.sessionId };
      },
      async rename(o: Record<string, unknown>) {
        calls.push(o);
      },
    },
    workspaceController: {
      async rename(o: { workspaceId: string; title: string }) {
        calls.push(o);
        spaces.find((x) => x.id === o.workspaceId)!.title = o.title;
      },
      async delete(o: { workspaceId: string }) {
        calls.push(o);
        spaces.splice(
          spaces.findIndex((w) => w.id === o.workspaceId),
          1,
        );
      },
      async insertBefore(o: Record<string, unknown>) {
        calls.push(o);
      },
      async insertSessionBefore(o: Record<string, unknown>) {
        calls.push(o);
      },
      async pinSession(o: Record<string, unknown>) {
        calls.push(o);
      },
      async archiveSession(o: Record<string, unknown>) {
        calls.push(o);
      },
      async unarchiveSession(o: Record<string, unknown>) {
        calls.push(o);
      },
    },
  };
  const native = new DshProjects(<T>(key: string) => services[key] as T);
  const service = await new Traceway({
    port: 0,
    assets: process.cwd(),
    home,
    dsh: true,
    native,
    demo: false,
    history: native.history(),
    channel: {
      info() {
        return { connected: true };
      },
      async create() {
        return 'local';
      },
      async send(session, text, id) {
        calls.push({ session, text, id });
      },
      async cancel() {},
    },
  }).start();
  t.after(async () => {
    await service.stop();
    await rm(base, { recursive: true, force: true });
  });
  const project = projectKey(root);
  const link = service.link!;
  const key = { workspace: 'shop', path: root, confirm: true };
  return {
    root,
    nested,
    other,
    home,
    service,
    project,
    rows,
    spaces,
    native,
    link,
    key,
    calls,
    reads: () => reads,
  };
}

test('DSH discovery is lazy, metadata-only, and uses durable project IDs even after a native rename', async (t) => {
  const { root, service, link, project, reads, key, home } = await fixture(t);
  assert.equal(service.books.size, 0);
  const catalog = await link.directory(project);
  assert.equal(catalog.items.length, 3);
  assert.equal(catalog.selected, 'shop');
  assert.equal(reads(), 0);
  assert.equal(service.books.size, 0);
  const b = await service.book(project);
  b.observe({ kind: 'exception', message: '原始记录' }, 'cli');
  const renamed = await link.manage({ ...key, action: 'rename', expectedTitle: '支付', title: '订单支付' });
  assert.equal(renamed.project, project);
  assert.equal(b.project.title, '订单支付');
  assert.equal(b.list().length, 1);
  assert.equal((await link.target('s1')).root, root);
  await assert.rejects(
    readFile(join(home, 'projects.json')),
    'Automatically discovered projects are not silently added to standalone settings',
  );
  await service.addProject(root, '本地目录');
  const standalone = JSON.parse(await readFile(join(home, 'projects.json'), 'utf8'));
  assert.equal(standalone.length, 1);
  assert.equal(standalone[0].title, '本地目录');
  assert.equal(standalone[0].nativeId, undefined);
  await link.manage({ ...key, action: 'remove', title: '订单支付' });
  assert.equal(b.project.nativeId, undefined);
  assert.equal(b.project.title, '本地目录');
  assert.match(await readFile(join(root, 'Checkout.tsx'), 'utf8'), /Checkout/);
});

test('registered nested workspaces, unassigned sessions and stale reassignments stay isolated', async (t) => {
  const { root, nested, other, link, project, native, rows, spaces, reads } = await fixture(t);
  assert.deepEqual(
    (await link.directory(project)).sessions.map((s) => s.session),
    ['s2', 's1', 'blank', 's3'],
  );
  assert.deepEqual(
    (await native.history().list(root)).map((s) => s.session),
    ['s2', 's1', 's3'],
  );
  assert.equal(workspaceFor(spaces, 'unknown', join(nested, 'service'))?.id, 'child');
  assert.equal((await link.target('sub')).root, nested);
  await assert.rejects(native.read(root, 'sub'));
  await assert.rejects(native.read(root, 'side'));
  assert.equal(reads(), 0);
  assert.deepEqual(
    (await native.read(root, 's1')).turns.map((t) => t.body),
    ['用户需要核对付款结果', '请确认单位'],
  );
  rows[0]!.cwd = other;
  await assert.rejects(link.target('s1'), /不一致/);
  await assert.rejects(native.read(root, 's1'));
  assert.equal(reads(), 1);
});

test('workspace and session commands require explicit, matching targets and never stop busy sessions', async (t) => {
  const { key, link, calls, rows, root } = await fixture(t);
  for (const body of [
    { ...key, action: 'remove', title: '错的标题' },
    { ...key, action: 'rename', title: '商城', expectedTitle: '旧标题' },
    { ...key, action: 'rename', title: '商城', expectedTitle: '支付', confirm: false },
    { ...key, action: 'pin', session: 'sub' },
    { ...key, action: 'pin', session: 's3' },
    { ...key, action: 'title', session: 's1', expectedTitle: 'changed', title: 'rename' },
    { ...key, action: 'new', path: join(root, 'child') },
  ])
    await assert.rejects(link.manage(body));
  rows[0]!.running = true;
  await assert.rejects(link.manage({ ...key, action: 'archive', session: 's1' }), /运行/);
  await assert.rejects(link.manage({ ...key, action: 'remove', title: '支付' }), /运行/);
  assert.equal(calls.length, 0);
  assert.equal((await link.dock('s1')).cards.find((c) => c.type === 'chat')?.quote, '');
  const excerpt = await link.excerpt('s1', 's2');
  assert.equal(excerpt.turns.length, 2);
  assert.doesNotMatch(JSON.stringify(excerpt), /private/);
  await assert.rejects(link.excerpt('s1', 'sub'));
  await assert.rejects(link.excerpt('s1', 's3'));
  rows[0]!.running = false;
  await link.manage({ ...key, action: 'archive', session: 's1' });
  assert.deepEqual(calls.pop(), { sessionId: 's1' });
  await link.manage({ ...key, action: 'new' });
  assert.equal(calls[0]!.workspaceId, 'shop');
  assert.equal(calls[0]!.cwd, undefined);
  await link.manage({ ...key, action: 'down' });
  assert.deepEqual(calls.at(-1), { workspaceId: 'shop', beforeWorkspaceId: 'other' });
});

test('explicit continuation is idempotent, isolated by request ID and does not expose model reasoning', async (t) => {
  const { service, project, link, calls, other } = await fixture(t);
  const requestId = randomUUID();
  const body = { session: 's1', kind: 'send', text: '请继续', requestId, confirm: true };
  await assert.rejects(link.deliver(project, { ...body, confirm: false }));
  await assert.rejects(link.deliver(project, { ...body, session: 'other' }));
  await assert.rejects(link.deliver(project, { ...body, session: 's3' }));
  await Promise.all([link.deliver(project, body), link.deliver(project, body)]);
  assert.equal(calls.length, 1);
  await assert.rejects(link.deliver(project, { ...body, text: 'different' }));
  await assert.rejects(link.deliver(project, { ...body, requestId: randomUUID() }));
  link.event('s1', 'user/message', { source: { rpcId: 'another' } });
  link.event('s1', 'turn/end', { reason: { kind: 'completed' } });
  assert.equal(link.receipt(project, requestId).state, 'queued');
  link.event('s1', 'user/message', { source: { rpcId: requestId } });
  link.event('s1', 'assistant/message', {
    message: {
      content: [
        { type: 'reasoning', text: 'hidden' },
        { type: 'text', text: '可公开的结论' },
      ],
    },
  });
  link.event('s1', 'turn/end', { reason: { kind: 'completed' } });
  assert.equal(link.receipt(project, requestId).state, 'done');
  assert.equal(link.receipt(project, requestId).output, '可公开的结论');
  assert.throws(() => link.receipt(projectKey(other), requestId));
  const cross = await fetch(service.url + '/api/dsh/deliver?project=' + project, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'https://example.invalid' },
    body: JSON.stringify(body),
  });
  assert.equal(cross.status, 403);
});
test('draft transfer is scoped to one conversation and consumed only after a matching insertion', async (t) => {
  const { link, project, calls } = await fixture(t);
  const input = { kind: 'draft', session: 's1', text: '待插入的内容' };
  await assert.rejects(link.deliver(project, input), /草稿/);
  link.companion = true;
  const r = await link.deliver(project, input);
  assert.ok('draft' in r);
  assert.equal(calls.length, 0);
  assert.equal((await link.dock('s2')).cards.filter((c) => c.type === 'draft').length, 0);
  link.consume('s2', r.draft);
  assert.equal((await link.dock('s1')).cards.filter((c) => c.type === 'draft')[0]?.quote, input.text);
  link.consume('s1', r.draft);
  assert.equal((await link.dock('s1')).cards.filter((c) => c.type === 'draft').length, 0);
});
test('DSH tool execution picks the actual Agent working directory and rejects an unrelated project', async (t) => {
  const { root, nested, project, service } = await fixture(t);
  const tool = createTools(Promise.resolve(service)).find((t) => t.name === 'traceway_list')!;
  const exec = { agent: { session: { header: { cwd: root } } } };
  const result = JSON.parse(await tool.execute({}, exec));
  assert.equal(result.selected, project);
  assert.equal(result.projects.length, 1);
  assert.equal(
    JSON.parse(await tool.execute({}, { agent: { session: { header: { cwd: nested } } } })).selected,
    projectKey(nested),
  );
  assert.match(await tool.execute({ project: projectKey(nested) }, exec), /不一致/);
  assert.match(
    await tool.execute({}, { agent: { session: { header: { cwd: join(root, '..', 'missing') } } } }),
    /未关联/,
  );
});
test('project brief distinguishes open, blocked, confirmed, archived records and never reads raw conversation bodies', async (t) => {
  const { service, project, reads } = await fixture(t);
  const book = await service.book(project),
    team = service.teams.get(project)!,
    library = service.libraries.get(project)!;
  const issue = book.observe({ kind: 'exception', message: '支付失败' }, 'cli').id!;
  library.create({ title: '未确认的功能草稿' });
  await library.conversation({ action: 'import', text: '不应进入进展的会议全文' });
  library.create({ title: '另一条草稿' });
  const input = {
    strategy: 'ask',
    tickets: [issue],
    goal: '核对支付结果',
    origin: { session: 's1', title: '原会话' },
    discussion: '用户想核对订单金额',
  };
  const packet = await team.preview(input);
  assert.match(packet.body, /用户想核对订单金额/);
  const w = await team.create({ input, digest: packet.digest, mode: 'external' });
  const claim = team.claim(w.id, 'guide', '助手');
  team.submit(w.id, 'guide', claim.runId, {
    outcome: 'blocked',
    summary: '尚待决定',
    question: '按元还是分？',
  });
  const brief = await briefing(service, project);
  assert.equal(brief.needInput, 1);
  assert.match(brief.text, /按元还是分/);
  assert.match(brief.text, /支付失败/);
  assert.doesNotMatch(brief.text, /未确认的功能草稿|不应进入进展的会议全文/);
  assert.equal(reads(), 0);
  assert.deepEqual(w.packet.input.origin, { session: 's1', title: '原会话' });
});
