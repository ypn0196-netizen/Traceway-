// Loaded only in the disposable desktop UI test. It deliberately has no network or filesystem access.
function* answer(text) {
  yield { type: 'block-start', index: 0, blockType: 'text' };
  yield { type: 'text-delta', index: 0, text };
  yield { type: 'block-end', index: 0, block: { type: 'text', text } };
  yield { type: 'usage', usage: { inputTokens: 1, outputTokens: 1 } };
  yield { type: 'finish', reason: { kind: 'stop' } };
}
export async function* chatTurn(step, out, randomUUID) {
  if (step.role) {
    out({
      liveExpert: step.role,
      phase: 'start',
      model: step.model,
      upstreamEditor: step.prompt.includes('面向第一次使用结算页的用户，分为确认订单、失败后重试两步。'),
    });
    await new Promise((r) => setTimeout(r, step.role === 'author' ? 5200 : 3400));
    const results = {
      editor: '面向第一次使用结算页的用户，分为确认订单、失败后重试两步。',
      researcher: '提醒用户确认收货地址和订单金额，尚未获得实测记录。',
      author: '支付失败后先核对订单状态，再决定是否重试。不要反复点击付款。',
      critic: '已核对表述。避免承诺所有付款方式都能自动恢复。',
      final: '付款未成功时，先查看订单状态。已付款请勿再次支付。未付款时核对收货地址和金额，再从原订单重试。',
    };
    out({ liveExpert: step.role, phase: 'finish' });
    yield* answer(results[step.role] || '已核对上游材料。');
    return;
  }
  const { kind, call, params, done, ok } = step.task;
  if (call && !step.returned) {
    const id = 'example_' + randomUUID().slice(0, 12),
      args = JSON.stringify(params);
    yield { type: 'block-start', index: 0, blockType: 'tool-call' };
    yield { type: 'tool-call-delta', index: 0, id, name: call, argumentsDelta: args };
    yield { type: 'block-end', index: 0, block: { type: 'tool-call', id, name: call, arguments: args } };
    yield { type: 'usage', usage: { inputTokens: 1, outputTokens: 1 } };
    yield { type: 'finish', reason: { kind: 'tool-calls' } };
    return;
  }
  const success = !ok || JSON.stringify(step.returned).includes(ok);
  out({
    example: kind,
    success,
    automatic: step.context,
    detail: success ? '' : JSON.stringify(step.returned || '').slice(0, 380),
  });
  const actual = (step.returned?.content || [])
    .filter((p) => p.type === 'text')
    .map((p) => p.text)
    .join('\n');
  const progress =
    kind === 'progress'
      ? actual
          .split('\n')
          .filter((line) => /^\s*(内容编辑|资料核对员|主笔)\s*·/.test(line))
          .map((line) => {
            const [name, status, task, detail] = line.trim().split(' · ');
            if (status === '执行中') return name + '正在' + task;
            if (status === '等待上游') return name + '在' + (detail || '等待前置步骤');
            return name + status;
          })
          .join('。') + '。'
      : done;
  yield* answer(success ? progress : '演练未收到预期工具记录，未确认本次处理。');
}
export function chatStep(messages, model) {
  function text(m) {
    return (m.content || [])
      .filter((p) => p.type === 'text')
      .map((p) => p.text)
      .join(' ');
  }
  const taskList = [
    [
      '把专家最终稿给我。',
      'delivery',
      'traceway_chat',
      { section: 'delivery' },
      '付款未成功时，先查看订单状态',
      '付款未成功时，先查看订单状态。已付款请勿再次支付。未付款时核对收货地址和金额，再从原订单重试。',
    ],
    [
      '请预览专家分工，写一份支付失败后的重试指南。先别启动。',
      'plan',
      'traceway_canvas',
      {
        action: 'plan',
        mode: 'writing',
        goal: '写一份支付失败后的重试指南',
        acceptance: '新用户能看懂，明确何时不能重复付款。',
      },
      '仅生成预览',
      '建议先并行核对读者和资料，再起草、审校和定稿。分工预览已放到画布，确认前不会启动新会话。',
    ],
    [
      '现在谁在工作？',
      'progress',
      'traceway_chat',
      { section: 'progress' },
      '内容编辑',
      '内容编辑正在工作，资料核对员等待内容编辑交付。主笔在等上游结果，之后由审校编辑和责任编辑接手。',
    ],
    [
      '把刚才的结论整理成一份画布文稿。',
      'draft',
      'traceway_canvas',
      {
        action: 'write',
        title: '付款失败后怎么做',
        revision: 0,
        text: '## 先看订单状态\n已付款时请勿再次提交。如果状态不明，先核对付款记录。\n\n## 再从原订单重试\n确认未付款后，核对收货地址和金额，再从原订单重试。',
      },
      '临时画布文稿 v1',
      '已经把两步操作写在当前会话的画布里，没有改动项目文件。',
    ],
    [
      '把这份文稿精简成一句话。',
      'edit',
      'traceway_canvas',
      {
        action: 'write',
        revision: 1,
        title: '付款失败后怎么做',
        text: '先确认订单未付款，再核对地址和金额，从原订单重试。',
      },
      '临时画布文稿 v2',
      '已精简成一句话，上一版仍可恢复。',
    ],
    [
      '恢复上一版。',
      'undo',
      'traceway_canvas',
      { action: 'undo', revision: 2 },
      '临时画布文稿 v3',
      '已恢复原来的两步说明。',
    ],
    ['收起画布。', 'close', undefined, {}, '', '已请求收起当前画布。'],
    ['打开画布。', 'open', undefined, {}, '', '已请求打开当前会话的画布。'],
    [
      '只看证据。',
      'evidence',
      'traceway_chat',
      { section: 'evidence' },
      '退出码',
      '已核对这次脚本运行的退出码。它只覆盖示例项目的单元测试，不能代替业务验收。',
    ],
    [
      '给我三句交接稿。',
      'handoff',
      'traceway_chat',
      { section: 'handoff' },
      '新手指南交接',
      '已整理交接稿，没有发送到其他会话。',
    ],
  ];
  const plain = messages.map(text);
  const role = plain.map((s) => s.match(/寻迹专家小组 · .+? \[(\w+)\]/)?.[1]).find(Boolean);
  if (role) return { role, model, prompt: plain.join('\n') };
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role !== 'user') continue;
    if (plain[i].trim() === '把审校节点改名为发布前审校，让资料核对员等编辑完成后再做，先不要启动。') {
      const after = messages.slice(i + 1),
        returned = after.filter((m) => m.role === 'tool');
      const context = after.some((m) => /用户要查看或调整当前流程/.test(text(m)));
      if (!returned.length)
        return {
          task: {
            kind: 'flow-edit-read',
            call: 'traceway_chat',
            params: { section: 'flow' },
            done: '',
            ok: '',
          },
          context,
        };
      const source = text(returned[0]);
      const planId = source.match(/"planId"\s*:\s*"([^"]+)"/)?.[1];
      if (!planId)
        return {
          task: { kind: 'flow-edit', done: '未能读取当前编排编号，未修改流程。', ok: 'planId' },
          returned: returned[0],
          context,
        };
      if (returned.length === 1)
        return {
          task: {
            kind: 'flow-edit-apply',
            call: 'traceway_canvas',
            params: {
              action: 'edit',
              planId,
              changes: [
                { op: 'update', key: 'critic', name: '发布前审校' },
                { op: 'update', key: 'researcher', needs: ['editor'] },
              ],
            },
            done: '',
            ok: '',
          },
          context,
        };
      return {
        task: {
          kind: 'flow-edit',
          done: '已将节点改名为发布前审校，并让资料核对员等待内容编辑。流程仍在预览，尚未启动。',
          ok: '发布前审校',
        },
        returned: returned.at(-1),
        context,
      };
    }
    const match = taskList.find((d) => plain[i].trim() === d[0]);
    if (!match) continue;
    const [, kind, call, params, ok, done] = match;
    const after = messages.slice(i + 1);
    return {
      task: { kind, call, params, ok, done },
      returned: after.find((m) => m.role === 'tool'),
      context: after.some(
        (m) =>
          m.role !== 'tool' &&
          /寻迹 · 当前会话|寻迹 · 本会话上次流程|寻迹画布中当前文稿|已向当前 DSH 会话请求|traceway_canvas 的 plan/.test(
            text(m),
          ),
      ),
    };
  }
}
