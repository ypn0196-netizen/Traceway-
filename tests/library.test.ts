import { test, type TestContext } from 'node:test';
import { strict as assert } from 'node:assert';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setImmediate as tick } from 'node:timers/promises';
import { Traceway, createTools, historySource } from '../src/server/plugin';
import { ProjectLibrary } from '../src/server/library';
import { parseTranscript, collect, localDoc, nextQuestion, parseAI } from '../src/server/requirements';
import { plainWords, exportSpec, type Thread } from '../src/shared/discovery';
import { utility, structuredDiff } from '../src/shared/utilities';
import { reviewHtml } from '../src/shared/share';

async function fixture(t: TestContext) {
  const base = await mkdtemp(join(tmpdir(), 'tw-discovery-'));
  const root = join(base, 'app');
  await mkdir(root);
  const sent: { id: string; text: string }[] = [],
    cancelled: string[] = [];
  let creates = 0;
  const s = await new Traceway({
    root,
    home: join(base, 'home'),
    assets: process.cwd(),
    port: 0,
    channel: {
      info: () => ({ connected: true }),
      async create() {
        return 'chat-' + ++creates;
      },
      async send(id, text) {
        sent.push({ id, text });
      },
      async cancel(id) {
        cancelled.push(id);
      },
    },
  }).start();
  const l = s.libraries.get(s.defaultProject)!;
  t.after(async () => {
    await s.stop();
    await rm(base, { recursive: true, force: true });
  });
  const done = (reply: string) => {
    const id = sent.at(-1)!.id;
    l.event(id, 'assistant/message', {
      message: {
        content: [
          { type: 'reasoning', text: 'hidden' },
          { type: 'text', text: reply },
        ],
      },
    });
    l.event(id, 'turn/end', { reason: { kind: 'completed' } });
  };
  return { s, l, sent, done, cancelled };
}
const transcript =
  '用户：场景：用户在订单详情里支付。\n痛点：重试丢失表单。\n目标：保留表单\n显示支付结果\n验收：重试前输入不丢\n只出现一笔账单\n限制：不改接口\n助手：我建议顺便换掉全部主题。';
test('a local brief extracts only explicit human answers, separates suggestions, and leaves open questions visible', () => {
  const rows = parseTranscript(transcript);
  assert.equal(rows.length, 2);
  const source = rows.map((t) => ({ ...t, thread: 'a', title: '订单' }));
  const state = collect(source);
  assert.equal(nextQuestion(state), undefined);
  const doc = localDoc('订单支付', source, state);
  assert.equal(doc.slices.length, 2);
  assert.equal(doc.slices[1]?.acceptance, '只出现一笔账单');
  assert.doesNotMatch(JSON.stringify(doc), /换掉全部主题/);
  assert.match(localDoc('订单', [], {}).questions, /谁会使用/);
  assert.match(plainWords('保持幂等性，保留 UI 兜底'), /只生效一次/);
  assert.equal(plainWords('500 件商品，HTTP 500'), '500 件商品，服务处理失败');
  assert.throws(() => parseAI('unstructured'));
  assert.throws(() => parseAI('{"title":"empty"}'));
});
test('session organization is project-local and document snapshots link chapters to selected source messages', async (t) => {
  const { l, s } = await fixture(t);
  const thread = (await l.conversation({ action: 'import', title: '支付需求', text: transcript })) as Thread;
  assert.equal(l.find('全部主题')[0], thread.id);
  await l.conversation({
    action: 'organize',
    ids: [thread.id],
    group: '支付组',
    starred: true,
    tags: ['结算', 'P0'],
  });
  await l.conversation({ action: 'organize', ids: [thread.id], auto: true });
  assert.equal(l.thread(thread.id).group, '支付组');
  assert.equal(l.index().threads[0]?.count, 2);
  const doc = l.create({ title: '支付改版', sources: [{ thread: thread.id, turn: thread.turns[0]!.id }] });
  assert.equal(doc.sources.length, 1);
  const formal = exportSpec(doc, false),
    plain = exportSpec(doc, true);
  const html = reviewHtml({
    ...doc,
    content: { ...doc.content, plain: '<script>example</script>', title: 'A & B' },
  });
  assert.doesNotMatch(html, /<script>|讨论来源|换掉全部主题/);
  assert.match(html, /A &amp; B/);
  assert.match(html, /&lt;script&gt;/);
  assert.match(formal, /讨论来源/);
  assert.doesNotMatch(plain, /讨论来源/);
  assert.doesNotMatch(formal, /换掉全部主题/);
  const copy = new ProjectLibrary(l.team, s.home, () => {});
  assert.equal(copy.requirement(doc.id).sources[0]?.thread, thread.id);
  assert.equal(copy.thread(thread.id).starred, true);
  assert.throws(() => l.create({ sources: [{ thread: 'invalid', turn: 'missing' }] }));
});
test('version control prevents overwrites, templates remain reviewable and confirmed slices create exactly once', async (t) => {
  const { l, s, sent } = await fixture(t);
  const doc = l.create({ title: '订单功能' });
  const action = (a: string, v: Record<string, unknown> = {}) =>
    l.modify(doc.id, { action: a, version: doc.version, ...v });
  await assert.rejects(action('confirm'), /验收/);
  await action('answer', { key: 'result', text: '保留收货地址\n保留发票信息' });
  await action('answer', { key: 'checks', text: '刷新后仍可见地址\n重新打开仍能看到发票' });
  await action('draft');
  assert.equal(doc.version, 2);
  assert.equal(doc.content.slices.length, 2);
  await assert.rejects(action('tasks', { ids: doc.content.slices.map((s) => s.id) }), /确认/);
  await assert.rejects(action('edit', { content: doc.content, version: 1 }), /版本/);
  await action('edit', { content: { ...doc.content, title: '新的名称' } });
  assert.equal(doc.version, 3);
  await action('restore', { past: 2 });
  assert.equal(doc.version, 4);
  assert.equal(doc.content.title, '订单功能');
  await action('confirm');
  assert.equal(doc.confirmed, 4);
  const ids = doc.content.slices.map((s) => s.id);
  const first = action('tasks', { ids, strategy: 'team' });
  await assert.rejects(action('tasks', { ids }), /正在创建|尚未建立/);
  await first;
  assert.ok(doc.content.slices.every((s) => s.taskId));
  assert.equal(l.team.dashboard().work.length, 2);
  assert.equal(sent.length, 0);
  await assert.rejects(action('tasks', { ids }), /尚未建立/);
  const reqTool = createTools(Promise.resolve(s)).find((t) => t.name === 'traceway_requirements')!;
  assert.match(await reqTool.execute({ project: s.defaultProject, requirement: doc.id }), /AI-001/);
  await action('edit', { content: { ...doc.content, plain: '现在不会丢失地址。' } });
  assert.equal(doc.confirmed, undefined);
  const task = doc.content.slices[0]!.taskId!;
  await l.team.command(task, { action: 'dispatch', confirm: true });
  await tick();
  assert.equal(sent.length, 2);
  await assert.rejects(l.team.command(task, { action: 'dispatch', confirm: true }));
});
test('DSH requirements use one session, ignore private blocks, and never destroy a draft after malformed output', async (t) => {
  const { l, sent, done, cancelled } = await fixture(t);
  const doc = l.create({ title: '优化付款' });
  const run = (action: string, text = '') =>
    l.modify(doc.id, { action, text, version: doc.version, confirm: true });
  await run('talk', '如何让所有人都理解？');
  await tick();
  assert.ok(doc.pending);
  await assert.rejects(run('talk', 'duplicate'));
  done('你希望在失败时保留哪些信息？');
  assert.equal(doc.turns.at(-1)?.body, '你希望在失败时保留哪些信息？');
  await run('aiDraft');
  await tick();
  done('not valid JSON');
  assert.equal(doc.version, 1);
  assert.ok(doc.error);
  await run('aiDraft');
  await tick();
  done(
    JSON.stringify({
      title: '付款重试',
      plain: '失败后不用重新填写',
      result: '保留内容',
      checks: '重试不丢信息',
      slices: [{ title: '支付页', goal: '保留信息', acceptance: '重试后还在' }],
    }),
  );
  assert.equal(doc.generatedBy, 'dsh');
  assert.equal(doc.content.title, '付款重试');
  assert.equal(doc.version, 2);
  assert.ok(sent.every((item) => item.id === sent[0]!.id && !item.text.includes('hidden')));
  await run('talk', '继续');
  await tick();
  await run('cancel');
  done('late event');
  assert.equal(cancelled.length, 1);
  assert.notEqual(doc.turns.at(-1)?.body, 'late event');
});
test('public history filters private messages, repeats safely and checks scope again on each read', async (t) => {
  const { l, s } = await fixture(t);
  const cwd = l.team.book.profile.root;
  const items = [
    { sessionId: 'ok', cwd, updatedAt: 5, projections: { values: { title: '支付需求' } } },
    { sessionId: 'other', cwd: cwd + '-sibling', updatedAt: 6 },
  ];
  let reads = 0;
  const source = historySource({
    get: () => ({
      list: async () => ({ items }),
      page: async () => {
        reads++;
        return {
          records: [
            {
              event: {
                type: 'user/message',
                seq: 0,
                time: 1,
                data: { source: { kind: 'user' }, content: [{ type: 'text', text: '需求' }] },
              },
            },
            {
              event: {
                type: 'user/message',
                seq: 1,
                time: 1,
                data: { source: { kind: 'traceway-rules' }, content: [{ type: 'text', text: 'internal' }] },
              },
            },
            {
              event: {
                type: 'assistant/message',
                seq: 2,
                time: 3,
                data: {
                  message: {
                    content: [
                      { type: 'text', text: '答案' },
                      { type: 'reasoning', text: 'private' },
                    ],
                  },
                },
              },
            },
          ],
          hasMore: false,
        };
      },
    }),
  });
  const lib = new ProjectLibrary(l.team, s.home, () => {}, source);
  await lib.conversation({ action: 'sync' });
  assert.equal(reads, 0);
  const index = lib.index();
  assert.equal(index.threads.length, 1);
  const id = index.threads[0]!.id;
  for (let i = 0; i < 2; i++) await lib.conversation({ action: 'read', id });
  const thread = lib.thread(id);
  assert.equal(thread.turns.length, 2);
  assert.doesNotMatch(JSON.stringify(thread), /private|internal/);
  items.shift();
  await assert.rejects(lib.conversation({ action: 'read', id }), /当前项目/);
});
test('local utilities preserve Unicode, large text differences, CSV escapes, structure and repeated parameters', async () => {
  const source = '寻迹 🚲 中文';
  assert.equal((await utility('base64', (await utility('base64', source)).text, '', true)).text, source);
  assert.equal((await utility('encoding', (await utility('encoding', source)).text, '', true)).text, source);
  const data = 'key,value\n001,"a,b"\n002,"多行\n""备注"""';
  const raw = (await utility('csv', data)).text;
  assert.equal((await utility('csv', raw, '', true)).text, data);
  assert.deepEqual(structuredDiff({ a: 1, b: 2 }, { b: 2, a: 1 }), []);
  assert.match((await utility('structure', '{"a":[1]}', '{"a":[2]}')).text, /\$\.a\[0\]/);
  assert.equal((await utility('diff', 'a\nb', 'a\nc')).lines?.filter((l) => l.type !== 'same').length, 2);
  assert.equal(JSON.parse((await utility('url', 'https://demo.local/?key=1&key=2')).text).查询参数.length, 2);
  assert.match((await utility('time', '0')).text, /1970-01-01/);
  assert.equal((await utility('uuid', '5')).text.split('\n').length, 5);
  assert.match((await utility('color', '#f00')).text, /rgb\(255, 0, 0\)/);
  assert.match((await utility('digest', 'abc')).text, /^ba7816bf/);
  assert.doesNotMatch((await utility('redact', 'token=nope')).text, /nope/);
  await assert.rejects(utility('json', '{broken'));
  await assert.rejects(utility('diff', 'x\n'.repeat(4000), 'x\n'.repeat(4000)));
});
