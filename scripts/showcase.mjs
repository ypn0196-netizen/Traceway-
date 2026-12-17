#!/usr/bin/env node
// A self-contained walkthrough with clearly labelled sample dialogue and handoffs.
import { mkdir, mkdtemp } from 'node:fs/promises';
import { resolve } from 'node:path';
import { homedir } from 'node:os';
import { Traceway } from './core.mjs';

const base = resolve(process.env.TRACEWAY_DEMO_HOME || resolve(homedir(), '.traceway', 'examples'));
await mkdir(base, { recursive: true });
const home = await mkdtemp(resolve(base, 'showcase-'));
const app = await new Traceway({ home, port: Number(process.env.TRACEWAY_DEMO_PORT || 18766) }).start();
try {
  const lib = app.libraries.get('playground');
  const book = await app.book('playground');
  const team = app.teams.get('playground');
  const issue = book.list().find((t) => t.status === 422);
  const conversation = await lib.conversation({
    action: 'import',
    title: '支付失败后，用户不想再填一遍',
    group: '演练 · 下单体验',
    text: [
      '用户：买家已经填写了收货地址，支付失败后还要从头再来，很容易放弃订单。',
      '助手：需要先弄清楚支付为什么失败，还要看失败后页面有没有保留原来的信息。',
      '用户：场景：在手机上完成结算的买家。',
      '痛点：支付服务拒绝小数金额，重试时还要重新输入地址。',
      '目标：按支付服务要求提交正确金额',
      '保留失败前的表单，让买家可以直接重试',
      '验收：订单显示 128.50 元时，服务实际收到 12850 分。',
      '支付失败后地址仍然可见，再次支付不会产生重复订单。',
      '限制：沿用原有的支付接口和页面组件。',
      '助手：结论：把金额转换和失败时保留表单拆成两个可以分别检查的任务。',
    ].join('\n'),
  });
  await lib.conversation({
    action: 'organize',
    ids: [conversation.id],
    starred: true,
    tags: ['支付', '移动端', '演练数据'],
  });
  const spec = lib.create({
    title: '订单支付与失败重试',
    sources: [{ thread: conversation.id, turn: conversation.turns[2].id }],
  });
  const input = {
    strategy: 'team',
    goal: '【演练】定位订单支付失败，保留用户输入，核对重试结果。',
    acceptance: '提交成功，订单显示 ¥128.50 时实收 12850 分。',
    tickets: [issue.id],
  };
  const packet = await team.preview(input);
  const plan = await team.create({ input, digest: packet.digest, mode: 'external' });
  const run = team.claim(plan.id, 'diagnose', '示例 · 人工填写');
  team.submit(plan.id, 'diagnose', run.runId, {
    outcome: 'done',
    summary: '演练证据：调用端把 128.50 直接传给要求整数分的支付服务，返回 HTTP 422。',
    files: ['web/checkout.mjs:6', 'server/payment.mjs:8'],
    evidence: ['演练项目的实际失败请求 · ' + issue.id],
  });
  await team.command(plan.id, {
    action: 'comment',
    text: '这是示例交接，未调用真实模型。可点「架构与影响」领取下一项，查看它将拿到的规则和材料。',
  });
  console.log('寻迹演练已就绪 ' + app.url + ' · ' + spec.id + ' · ' + plan.id);
  const stop = async () => {
    await app.stop();
    process.exitCode = 0;
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
} catch (error) {
  await app.stop();
  throw error;
}
