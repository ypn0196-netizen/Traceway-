import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { setImmediate as tick } from 'node:timers/promises';
import { Traceway, createTools, hostChannel } from '../src/server/plugin';
import { type Channel, Team } from '../src/server/team';
import { blueprint, describeGraph } from '../src/server/blueprint';
import { assignment, delivery, matchedGuidelines, guideline } from '../src/server/context';
import { concepts } from '../src/server/context';
import { type Role } from '../src/shared/work';

async function setup(t: TestContext, hooks: Partial<Channel> = {}) {
  const dir = await mkdtemp(path.join(tmpdir(), 'traceway-team-'));
  const project = path.join(dir, 'project'),
    home = path.join(dir, 'history');
  await mkdir(path.join(project, 'src'), { recursive: true });
  await mkdir(path.join(project, 'server'));
  await writeFile(
    path.join(project, 'src', 'Checkout.tsx'),
    "import { pay } from './client';\nexport function Checkout(){ return pay(); }",
  );
  await writeFile(
    path.join(project, 'src', 'client.ts'),
    "export function pay(){ return fetch('/api/orders/879',{method:'POST'}); }",
  );
  await writeFile(
    path.join(project, 'server', 'app.ts'),
    "import { submit } from './service';\napp.post('/api/orders/:id', handler);\nfunction handler(){ return submit(); }",
  );
  await writeFile(
    path.join(project, 'server', 'service.ts'),
    "export function submit(){\n  throw Error('ORDER_BROKEN');\n}",
  );
  await writeFile(
    path.join(project, 'traceway.json'),
    JSON.stringify({
      agentRules: [
        { id: 'all', title: '统一约定', body: '所有结论写清依据。' },
        { id: 'front', title: '页面规范', body: '复用金额组件。', roles: ['implement'], path: 'src/*' },
        { id: 'back', title: '验证标准', body: '补回归测试。', roles: ['test', 'review'], keywords: ['支付'] },
        { id: 'other', title: '无关模块', body: '导出的文件名使用日期。', keywords: ['导出'] },
      ],
    }),
  );
  const sent: { session: string; prompt: string; key: string }[] = [],
    cancelled: string[] = [];
  let next = 0;
  const channel: Channel = {
    info: () => ({ connected: true, model: 'isolated fixture' }),
    async create(cwd) {
      assert.equal(cwd, project);
      return 'test-session-' + ++next;
    },
    async send(session, prompt, key) {
      sent.push({ session, prompt, key });
    },
    async cancel(id) {
      cancelled.push(id);
    },
    ...hooks,
  };
  const service = await new Traceway({ root: project, port: 0, assets: process.cwd(), home, channel }).start();
  t.after(async () => {
    await service.stop();
    await rm(dir, { recursive: true, force: true });
  });
  const book = await service.book(service.defaultProject),
    team = service.teams.get(service.defaultProject)!;
  const ticket = book.observe(
    {
      kind: 'request',
      url: 'http://localhost:8080/api/orders/879',
      method: 'POST',
      status: 500,
      message: 'ORDER_BROKEN',
      frames: [{ file: 'src/client.ts', line: 1 }],
      page: 'http://localhost:8080/cart?private=hidden',
    },
    'extension',
  ).id!;
  const input = {
    goal: '定位并修复订单支付失败',
    acceptance: '重新支付成功',
    strategy: 'team',
    tickets: [ticket],
    files: ['src/Checkout.tsx'],
  };
  const plan = await team.preview(input);
  const start = (mode = 'external') => team.create({ mode, confirm: true, input, digest: plan.digest });
  function end(index: number, reply: string, reason = 'completed') {
    const { session } = sent[index]!;
    team.event(session, 'assistant/message', {
      message: {
        content: [
          { type: 'reasoning', text: 'never copy' },
          { type: 'text', text: reply },
        ],
      },
    });
    team.event(session, 'turn/end', { reason: { kind: reason } });
  }
  return { service, project, home, book, team, plan, input, start, end, sent, cancelled, ticket, channel };
}
test('architecture is independent of tickets and links page, API client, method, handler and service', async (t) => {
  const { book } = await setup(t);
  book.clear();
  const g = blueprint(book);
  assert.equal(g.points.length, 5);
  assert.deepEqual([...new Set(g.links.map((l) => l.kind))].sort(), ['call', 'handle', 'request']);
  const area = describeGraph(g, ['api:POST /api/orders/:id'], 2);
  assert.equal(area.points.length, 5);
  assert.ok(area.relations.some((x) => x.includes('server/service.ts')));
  assert.ok(area.relations.some((x) => x.includes('src/Checkout.tsx')));
});
test('context is scoped by target, role and opt-out, and only includes source excerpts on request', async (t) => {
  const { team, plan, input } = await setup(t);
  assert.match(plan.body, /ORDER_BROKEN/);
  assert.match(plan.body, /src\/client\.ts/);
  assert.doesNotMatch(plan.body, /throw Error|private=hidden/);
  const implement = delivery(plan, 'implement'),
    test = delivery(plan, 'test');
  assert.match(implement, /复用金额组件/);
  assert.doesNotMatch(implement, /补回归测试|导出的文件名/);
  assert.match(test, /补回归测试/);
  assert.doesNotMatch(test, /复用金额组件/);
  const smaller = await team.preview({
    ...input,
    excludeFiles: ['src/Checkout.tsx', 'src/client.ts'],
    skipRules: ['repo-all'],
    snippets: true,
  });
  assert.match(smaller.body, /throw Error/);
  assert.doesNotMatch(smaller.body, /src\/client\.ts|Checkout\.tsx/);
  assert.doesNotMatch(delivery(smaller, 'implement'), /所有结论写清依据|复用金额组件/);
  assert.notEqual(smaller.digest, plan.digest);
  await assert.rejects(
    team.create({ mode: 'external', input: { ...input, goal: '换了目标' }, digest: plan.digest }),
    /重新预览/,
  );
  assert.equal(team.inline('支付'), '');
  team.configure({ autoInject: true });
  assert.match(team.inline('支付'), /所有结论写清依据/);
  assert.doesNotMatch(team.inline('支付'), /补回归测试/);
  const custom = guideline({ title: '订单', keywords: ['Checkout'], path: 'src/*', body: '检查分支' });
  assert.equal(matchedGuidelines([custom], 'Checkout', ['server/test.ts']).length, 0);
  assert.equal(matchedGuidelines([custom], 'Checkout', ['src/test.ts']).length, 1);
});
test('a real scheduler waits at fan-in, keeps role-specific results, and gates human acceptance', async (t) => {
  const { start, team, sent, end, book, ticket } = await setup(t);
  const w = await start('dsh');
  await tick();
  assert.equal(sent.length, 2);
  assert.equal(new Set(sent.map((x) => x.session)).size, 2);
  assert.match(sent[0]!.prompt, /复现与定位/);
  assert.match(sent[1]!.prompt, /架构与影响/);
  end(0, '复现证据 422\n[TW:DONE]');
  await tick();
  assert.equal(sent.length, 2);
  end(0, '重复副本 [TW:DONE]');
  await tick();
  assert.equal(sent.length, 2);
  end(1, '影响支付调用方\n[TW:DONE]');
  await tick();
  assert.equal(sent.length, 3);
  assert.match(sent[2]!.prompt, /复现证据 422/);
  assert.match(sent[2]!.prompt, /影响支付调用方/);
  assert.doesNotMatch(sent[2]!.prompt, /重复副本|never copy|补回归测试/);
  end(2, '文件: src/client.ts\n修复已实现 [TW:DONE]');
  await tick();
  assert.equal(sent.length, 5);
  assert.ok(sent.slice(3).every((x) => x.prompt.includes('修复已实现') && x.prompt.includes('补回归测试。')));
  end(3, '审查通过 [TW:DONE]');
  end(4, '验证: pnpm test 成功 [TW:DONE]');
  await tick();
  assert.equal(w.state, 'review');
  assert.equal(book.detail(ticket).state, 'checking');
  await assert.rejects(team.command(w.id, { action: 'accept', text: '' }));
  await team.command(w.id, { action: 'accept', text: '已核对页面和订单结果。' });
  assert.equal(w.state, 'accepted');
  assert.equal(book.detail(ticket).state, 'resolved');
});
test('a blocked agent does not unblock implementation, and a stale session cannot complete a new attempt', async (t) => {
  const { team, sent, start, end } = await setup(t);
  const w = await start('dsh');
  await tick();
  end(0, '只读排查完成 [TW:DONE]');
  end(1, '以分为准吗？ [TW:BLOCKED]');
  assert.equal(w.state, 'blocked');
  assert.equal(sent.length, 2);
  await team.command(w.id, { action: 'retry', role: 'impact', text: '用分', confirm: true });
  await tick();
  assert.equal(sent.length, 3);
  assert.match(sent[2]!.prompt, /用分/);
  end(1, '已过期 [TW:DONE]');
  await tick();
  assert.equal(sent.length, 3);
  end(2, '确认以分计费 [TW:DONE]');
  await tick();
  assert.equal(sent.length, 4);
  assert.match(sent[3]!.prompt, /只读排查完成/);
  assert.doesNotMatch(sent[3]!.prompt, /已过期/);
  end(3, '没有结束标记');
  assert.equal(w.state, 'blocked');
  assert.match(w.jobs[2]!.result!.summary, /未收到/);
});
test('manual and MCP agents can claim only once, cannot skip dependencies and can rework after a failure', async (t) => {
  const { start, team } = await setup(t);
  const w = await start();
  assert.throws(() => team.claim(w.id, 'implement', 'premature'), /尚未就绪/);
  const one = team.claim(w.id, 'diagnose', 'a');
  assert.throws(() => team.claim(w.id, 'diagnose', 'b'), /被领取/);
  assert.throws(() => team.submit(w.id, 'diagnose', 'wrong', { outcome: 'done', summary: 'no' }), /失效/);
  team.submit(w.id, 'diagnose', one.runId, { outcome: 'done', summary: '现场证据' });
  function submit(role: Role, summary: string, outcome = 'done') {
    const job = team.claim(w.id, role, 'external');
    team.submit(w.id, role, job.runId, { outcome, summary });
  }
  submit('impact', '影响分析');
  submit('implement', '初版实现');
  submit('review', '边界输入没处理', 'failed');
  submit('test', '正常路径通过');
  assert.equal(w.state, 'blocked');
  await team.command(w.id, { action: 'rework', text: '补齐异常处理' });
  assert.deepEqual(
    w.jobs.map((j) => j.status),
    ['done', 'done', 'ready', 'waiting', 'waiting'],
  );
  const prompt = assignment(w, w.jobs[2]!);
  assert.match(prompt, /边界输入没处理/);
  assert.match(prompt, /补齐异常处理/);
  assert.equal(w.jobs[2]!.attempt, 2);
});
test('stop cancels each live session and ignores late events; restart blocks in-flight work', async (t) => {
  const { start, team, book, home, cancelled, sent, end } = await setup(t);
  const w = await start('dsh');
  await tick();
  const loaded = new Team(book, home, () => {});
  assert.equal(loaded.find(w.id).state, 'blocked');
  assert.ok(
    loaded
      .find(w.id)
      .jobs.slice(0, 2)
      .every((j) => j.status === 'blocked'),
  );
  loaded.dispose();
  await team.command(w.id, { action: 'stop' });
  assert.equal(w.state, 'stopped');
  assert.equal(cancelled.length, 2);
  end(0, 'late [TW:DONE]');
  end(1, 'late [TW:DONE]');
  await tick();
  assert.equal(sent.length, 2);
});
test('DSH tools return scoped context, source lines, relations, and real claims through the same registry', async (t) => {
  const { service, start, book } = await setup(t);
  const tools = createTools(Promise.resolve(service), book.profile.id);
  const call = (name: string, args: Record<string, unknown>) =>
    tools.find((t) => t.name === 'traceway_' + name)!.execute(args);
  const task = await start();
  const overview = await call('architecture', { file: 'src/client.ts' });
  assert.match(overview, /api\/orders/);
  assert.match(
    await call('context', { goal: '支付', files: ['src/client.ts'], role: 'implement' }),
    /复用金额组件/,
  );
  assert.match(await call('source', { file: 'src/Checkout.tsx', line: 2 }), /return pay/);
  const pick = JSON.parse(await call('claim', { task: task.id, role: 'impact', owner: 'worker' }));
  assert.match(pick.prompt, /架构与影响/);
  const returned = JSON.parse(
    await call('report', { ...pick, task: task.id, outcome: 'done', summary: '无其他依赖' }),
  );
  assert.deepEqual(returned.ready, ['diagnose']);
});
test('host adapter supplies cwd, queued prompt receipt, model and cancellation without needing an external model', async () => {
  const requests: any[] = [];
  const host = hostChannel({
    get: (key) =>
      key === 'agentDefaultModel'
        ? { currentSelection: () => ({ provider: 'local', model: 'fixture' }) }
        : {
            create: async (o: any) => {
              requests.push(o);
              return { sessionId: 'isolated' };
            },
            prompt: async (o: any) => {
              requests.push(o);
              return { accepted: true };
            },
            cancel: (o: any) => requests.push(o),
          },
  });
  assert.deepEqual(host.info(), { connected: true, model: 'local / fixture' });
  const id = await host.create('/tmp/project');
  await host.send(id, 'read task', 'r1', new AbortController().signal);
  await host.cancel(id);
  assert.equal(requests[0].cwd, '/tmp/project');
  assert.deepEqual(requests[1], {
    sessionId: id,
    requestId: 'r1',
    mode: 'queue',
    content: [{ type: 'text', text: 'read task' }],
  });
  assert.deepEqual(requests[2], { sessionId: id });
});

test('task fingerprint uses real scanned files, separates selected paths and maintains the same baseline after retries', async (t) => {
  const { team, start, project } = await setup(t);
  const task = await start();
  assert.equal((await team.compare(task.id)).count, 0);
  await writeFile(path.join(project, 'src/client.ts'), 'export const price=100;');
  await writeFile(path.join(project, 'extra.ts'), 'export const a=3;');
  await rm(path.join(project, 'server/service.ts'));
  const changes = await team.compare(task.id);
  assert.equal(changes.count, 3);
  assert.ok(changes.rows.some((r) => r.file === 'src/client.ts' && r.inScope && r.status === '修改'));
  assert.ok(changes.rows.some((r) => r.file === 'extra.ts' && !r.inScope && r.status === '新增'));
  assert.ok(changes.rows.some((r) => r.file === 'server/service.ts' && r.status === '移出索引'));
  assert.equal(team.find(task.id).lastCheck?.count, 3);
});

test('peer findings are addressed to the next role, delivered once to a live session, and never count as completion', async (t) => {
  const { team, start, sent, end } = await setup(t);
  const w = await start('dsh');
  await tick();
  const sender = w.jobs[0]!;
  assert.throws(() =>
    team.message(w.id, { role: sender.role, runId: 'old', to: 'impact', summary: 'invalid' }),
  );
  const note = { role: sender.role, runId: sender.runId, to: 'impact', summary: 'verify the client contract' };
  team.message(w.id, note);
  team.message(w.id, note);
  assert.equal(team.takeMessages(sent[0]!.session), '');
  assert.match(team.takeMessages(sent[1]!.session), /verify the client contract/);
  assert.equal(team.takeMessages(sent[1]!.session), '');
  team.message(w.id, { to: 'implement', summary: 'only change the pay action' }, true);
  assert.equal(w.jobs.filter((j) => j.status === 'running').length, 2);
  end(0, 'ready [TW:DONE]');
  end(1, 'ready [TW:DONE]');
  await tick();
  assert.match(sent[2]!.prompt, /only change the pay action/);
  assert.doesNotMatch(sent[2]!.prompt, /verify the client contract/);
  assert.throws(() => team.message(w.id, note));
});

test('business language can select English symbols and teams may override their vocabulary locally', async (t) => {
  const { team, project, book } = await setup(t);
  const human = await team.preview({ goal: '为什么订单支付失败？', strategy: 'ask' });
  assert.ok(human.paths.some((p) => p.file === 'src/client.ts' || p.file === 'src/Checkout.tsx'));
  assert.equal(concepts('定位收银台', new Map([['收银台', ['submitOrder']]])).get('submitOrder'), '收银台');
  await writeFile(
    path.join(project, 'traceway.json'),
    JSON.stringify({ vocabulary: { 流转中心: ['Checkout'] } }),
  );
  await book.index.refresh();
  const custom = await team.preview({ goal: '流转中心在哪里处理', strategy: 'ask' });
  assert.ok(custom.paths.some((p) => p.file === 'src/Checkout.tsx' && p.via.includes('流转中心')));
  const off = await team.preview({ goal: '流转中心在哪里处理', strategy: 'ask', autoFind: false });
  assert.equal(off.paths.length, 0);
});
