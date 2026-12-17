import { strict as assert } from 'node:assert';
import { join } from 'node:path';

export async function verifyChat({
  page,
  api,
  project,
  session,
  second,
  observed,
  output,
  shots,
  web = false,
}) {
  const desk = page.locator('.tc-board:visible').first();
  const editor = page.locator('[contenteditable="true"]:visible').last();
  const bar = page.locator('.tc-dock:visible').first();
  const button = (name) => page.getByRole('button', { name, exact: true }).first();
  const image = async (name) => {
    await page.mouse.move(25, 245);
    await page.waitForTimeout(330);
    await page.screenshot({ path: join(shots, 'native-' + name + '.png') });
  };
  const wait = async (fn, label, ms = 14500) => {
    const until = Date.now() + ms;
    do {
      if (await fn()) return;
      await page.waitForTimeout(160);
    } while (Date.now() < until);
    throw Error('Timed out: ' + label);
  };
  const send = async (content, name) => {
    const count = (await observed()).filter((v) => v.example === name).length;
    await editor.click();
    if ((await editor.innerText()).trim()) {
      await editor.press('Control+a');
      await editor.press('Backspace');
      await wait(async () => !(await editor.innerText()).trim(), 'clear synthetic unsent draft');
    }
    await page.keyboard.insertText(content);
    await wait(
      async () => (await editor.innerText()).trim() === content,
      'exact text in the original composer',
    );
    await page.waitForTimeout(160);
    await editor.press('Enter');
    await wait(
      async () => (await observed()).filter((v) => v.example === name).length > count,
      'response: ' + name,
    );
    const event = (await observed()).filter((v) => v.example === name).at(-1);
    console.log('Chat round', name, JSON.stringify(event));
    assert.equal(event.success, true);
    await wait(async () => !(await editor.innerText()).trim(), 'empty native composer');
    await page.waitForTimeout(330);
  };
  const data = async (sid = session) =>
    page.evaluate(async (sid) => {
      const res = await fetch('/traceway/companion?session=' + encodeURIComponent(sid) + '&canvas=1');
      if (!res.ok) throw Error('Companion returned HTTP ' + res.status);
      return res.json();
    }, sid);
  const readonly = async () => {
    const list = await observed();
    return list.filter((v) => v.liveExpert && v.phase === 'start').length;
  };
  const status = () => desk.innerText({ timeout: 1200 }).catch(() => '');
  const width = async (w) => {
    await page.setViewportSize({ width: w, height: 950 });
    await page.waitForTimeout(550);
    const clipped = await page
      .locator('.tc-native:visible')
      .evaluateAll((nodes) =>
        nodes
          .filter((n) => n.scrollWidth > n.clientWidth + 2)
          .map((n) => [n.className, n.clientWidth, n.scrollWidth]),
      );
    assert.deepEqual(clipped, [], 'layout ' + w);
  };
  try {
    await button('打开寻迹画布').waitFor();
    assert.equal((await data()).project, project);
    await editor.click();
    await page.keyboard.insertText('优化结算页');
    await bar.getByText(/你最想改善/).waitFor();
    await image('suggestion');
    await button('打开寻迹画布').click();
    await desk.waitFor();
    assert.equal(await desk.getAttribute('data-session'), session);
    assert.equal(
      await desk.evaluate((el) => !!el.closest('.tc-dock')),
      false,
      'real native right tab expected',
    );
    assert.equal(
      await editor.evaluate((el) => !!el.closest('.tc-native')),
      false,
      'composer belongs to the original DSH chat',
    );
    assert.match(await editor.innerText(), /优化结算页/);
    await image('empty');
    await send('请预览专家分工，写一份支付失败后的重试指南。先别启动。', 'plan');
    await desk.getByText('尚未启动', { exact: true }).waitFor();
    for (const key of ['editor', 'researcher', 'author', 'critic', 'final'])
      await desk.locator(`[data-flow-node="${key}"]`).waitFor({ state: 'attached' });
    assert.equal(await readonly(), 0);
    await image('plan');
    const initial = (await data()).plan;
    assert.deepEqual(initial.flow.nodes.find((n) => n.key === 'researcher').needs, []);
    await send('把审校节点改名为发布前审校，让资料核对员等编辑完成后再做，先不要启动。', 'flow-edit');
    await wait(async () => {
      const plan = (await data()).plan;
      return (
        plan?.id !== initial.id &&
        plan?.flow.nodes.find((n) => n.key === 'critic')?.name === '发布前审校' &&
        plan?.flow.nodes.find((n) => n.key === 'researcher')?.needs.includes('editor')
      );
    }, 'chat edit in current plan');
    await desk.locator('[data-flow-node="critic"]').getByText('发布前审校').waitFor();
    await desk.locator('[data-flow-edge="editor-researcher"]').waitFor({ state: 'attached' });
    assert.equal(await readonly(), 0, 'chat edit only changes the preview');
    await image('chat-flow-edit');
    const original = (await data()).plan.flow.nodes.find((n) => n.key === 'editor');

    // Change the actual graph in the native chat: move one node, then turn the
    // change an edge through the visual editor, and restore the intended dependency.
    const editorNode = desk.locator('[data-flow-node="editor"]');
    const editorWrapper = editorNode.locator(
      'xpath=ancestor::div[contains(concat(" ", normalize-space(@class), " "), " react-flow__node ")][1]',
    );
    const before = await editorWrapper.getAttribute('style');
    const box = await editorNode.boundingBox();
    assert.ok(box, 'editor node must be visible and draggable');
    await page.mouse.move(box.x + box.width / 2, box.y + 24);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 36, box.y + 28, { steps: 8 });
    await page.mouse.up();
    await wait(async () => (await editorWrapper.getAttribute('style')) !== before, 'node moved');
    await desk.locator('[data-flow-node="researcher"]').click();
    const model = desk.locator('[data-flow-model]');
    const reasoning = await model
      .locator('option')
      .evaluateAll((options) => options.map((o) => o.value).find((v) => v.includes('traceway-reasoning')));
    assert.ok(reasoning, 'fixture reasoning model must be available');
    await model.selectOption(reasoning);
    const prerequisite = desk.locator('[data-flow-prerequisite="editor"]');
    assert.equal(await prerequisite.isChecked(), true, 'chat change must appear in the visual editor');
    await prerequisite.uncheck();
    await desk.locator('[data-flow-edge="editor-researcher"]').waitFor({ state: 'detached' });
    await prerequisite.check();
    await desk.locator('[data-flow-edge="editor-researcher"]').waitFor({ state: 'attached' });
    assert.equal(await readonly(), 0, 'editing must not start sessions');
    await image('edited-flow');
    await desk.getByRole('button', { name: '保存编排', exact: true }).click();
    await wait(async () => {
      const plan = (await data()).plan;
      return (
        !!plan?.flow.nodes.find((n) => n.key === 'researcher')?.needs.includes('editor') &&
        !!plan.flow.nodes.find((n) => n.key === 'editor')?.position
      );
    }, 'saved dependency');
    const saved = (await data()).plan;
    assert.notDeepEqual(
      saved.flow.nodes.find((n) => n.key === 'editor').position,
      original.position,
      'node position persisted',
    );
    assert.ok(
      JSON.stringify(saved.selections.find((s) => s.key === 'researcher')).includes('traceway-reasoning'),
      'chosen model must be resolved in the saved plan',
    );
    assert.ok(!(await data(second)).plan, 'other chat must not receive the edited plan');
    assert.equal(await readonly(), 0, 'saving must not start sessions');
    await desk.getByRole('button', { name: '确认启动 5 个会话' }).click();
    await wait(async () => (await readonly()) >= 1, 'verified user launch');
    await wait(async () => /内容编辑/.test(await status()) && /执行中/.test(await status()), 'active roles');
    await send('现在谁在工作？', 'progress');
    await image('activity');
    await wait(
      async () => /撰写初稿/.test(await status()) && /主笔[\s\S]{0,10}执行中/.test(await status()),
      'writer working',
    );
    await editor.click();
    await page.keyboard.insertText('请保留划分好的步骤。');
    await image('working');
    assert.ok((await data()).activities.some((t) => t.kind === 'experts' && t.state === 'busy'));
    assert.equal((await data(second)).activities.filter((t) => t.kind === 'experts').length, 0);
    await wait(
      async () => !!(await data()).activities.find((t) => t.kind === 'experts' && t.state === 'done'),
      'expert completion',
      25000,
    );
    assert.equal(await readonly(), 5);
    const events = (await observed()).filter((v) => v.liveExpert);
    const editorFinished = events.findIndex((v) => v.liveExpert === 'editor' && v.phase === 'finish');
    const researcherStarted = events.findIndex((v) => v.liveExpert === 'researcher' && v.phase === 'start');
    assert.ok(
      editorFinished >= 0 && researcherStarted > editorFinished,
      'researcher must start after editor finished',
    );
    assert.ok(events[researcherStarted].upstreamEditor, 'researcher prompt must include the editor result');
    assert.match(
      events[researcherStarted].model,
      /traceway-reasoning/,
      'the selected model must actually receive the prompt',
    );
    const completed = (await data()).activities.find((t) => t.kind === 'experts' && t.state === 'done');
    assert.ok(
      completed.flow.nodes.find((n) => n.key === 'researcher').needs.includes('editor'),
      'activity retains executed graph',
    );
    await desk.getByRole('button', { name: '查看交付', exact: true }).click();
    await desk.getByText(/付款未成功时，先查看订单状态/).waitFor();
    await image('delivery');
    await desk.getByRole('button', { name: '关闭交付内容' }).click();
    assert.match(await editor.innerText(), /保留划分好的步骤/);
    await send('把专家最终稿给我。', 'delivery');
    assert.ok((await observed()).some((event) => event.example === 'delivery' && event.automatic));
    await send('把刚才的结论整理成一份画布文稿。', 'draft');
    await desk.getByText('先看订单状态', { exact: true }).waitFor();
    await image('draft');
    await send('把这份文稿精简成一句话。', 'edit');
    await desk.getByText('先确认订单未付款，再核对地址和金额，从原订单重试。', { exact: true }).waitFor();
    await send('恢复上一版。', 'undo');
    await desk.getByText('先看订单状态', { exact: true }).waitFor();
    assert.equal((await data()).draft.revision, 3);
    assert.equal((await data(second)).draft, undefined);
    await send('收起画布。', 'close');
    await desk.waitFor({ state: 'hidden', timeout: 10500 });
    await page.waitForTimeout(1800);
    assert.equal(await desk.isVisible(), false);
    await send('打开画布。', 'open');
    await desk.waitFor({ state: 'visible', timeout: 10500 });
    if (!web) {
      const check = await page.evaluate(
        async ({ project, session }) => {
          const req = async (path, body) => {
            const r = await fetch(
              '/traceway/workbench/api/engineering/' + path + '?project=' + project,
              body
                ? {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', 'X-Traceway-Panel': '1' },
                    body: JSON.stringify(body),
                  }
                : {},
            );
            return r.json();
          };
          const state = await req('state');
          const target = state.targets.find((t) => t.path === '.');
          const test = target.checks.find((t) => t.id === 'test');
          return req('run', {
            tool: 'verify',
            fields: { target: '.', script: 'test', hash: test.hash, session },
            confirm: true,
            request: crypto.randomUUID(),
          });
        },
        { project, session },
      );
      assert.ok(check.id, JSON.stringify(check).slice(0, 200));
      await wait(
        async () => (await data()).evidence.some((e) => e.id === check.id && e.state === 'done'),
        'real process evidence',
        18000,
      );
      await send('只看证据。', 'evidence');
      await desk
        .getByText(/退出码 0/)
        .first()
        .waitFor();
      await image('evidence');
    } else {
      assert.equal(await page.getByRole('button', { name: '寻迹工具', exact: true }).count(), 0);
      await desk.getByRole('button', { name: '证据', exact: true }).click();
      await desk
        .getByText(/没有本轮变更可绑定|未找到与这轮改动对应/)
        .first()
        .waitFor();
      await image('no-evidence');
    }
    const context = (await observed()).filter((x) => x.example);
    assert.ok(
      context.some((x) => x.example === 'flow-edit' && x.automatic),
      'missing current graph during chat edit',
    );
    assert.ok(
      context.some((x) => x.example === 'progress' && x.automatic),
      'missing current chat evidence at pre-step',
    );
    assert.ok(context.some((x) => x.example === 'close' && x.automatic));
    const history = await api('dsh/messages?project=' + project + '&session=' + session);
    assert.equal(history.turns.filter((t) => t.who === 'user' && t.body.includes('现在谁在工作')).length, 1);
    assert.ok(history.turns.some((t) => t.who === 'assistant' && t.body.includes('主笔')));
    assert.ok(history.turns.some((t) => t.who === 'user' && t.body.includes('把审校节点改名')));
    await page.getByText('项目上下文核对', { exact: true }).first().click();
    await wait(async () => (await bar.getAttribute('data-session')) === second, 'session changed');
    await button('打开寻迹画布').click();
    await desk.waitFor();
    await wait(async () => (await desk.getAttribute('data-session')) === second, 'second session board');
    assert.doesNotMatch(await status(), /支付失败后的重试指南|先看订单状态|付款失败后怎么做/);
    await page.getByText('付款问题跟进', { exact: true }).first().click();
    await wait(async () => (await bar.getAttribute('data-session')) === session, 'return to original');
    await button('打开寻迹画布').click();
    await desk.getByRole('button', { name: /^文稿/ }).click();
    await desk.getByText('先看订单状态', { exact: true }).waitFor();
    await width(1040);
    await width(820);
    await width(1440);
    await send('收起画布。', 'close');
    await desk.waitFor({ state: 'hidden', timeout: 10500 });
    await width(390);
    await button('打开寻迹画布').click();
    await page.locator('.tc-inline:visible').first().waitFor();
    assert.ok(await editor.isVisible());
    await image('narrow');
    const inline = page.locator('.tc-inline:visible').first();
    await inline.getByRole('button', { name: /^流程/ }).click();
    await inline.locator('[data-flow-node="editor"]').waitFor({ state: 'visible' });
    await page.waitForTimeout(480);
    const bounds = await inline.boundingBox();
    const lastNode = await inline.locator('[data-flow-node="final"]').boundingBox();
    assert.ok(
      lastNode.y + lastNode.height <= bounds.y + bounds.height + 1,
      'last step must fit above the composer',
    );
    assert.ok(lastNode.y >= bounds.y, 'last step must not be clipped at the top');
    await image('narrow-flow');
    await page.locator('.tc-inline:visible').getByRole('button', { name: '收起', exact: true }).click();
    await width(1440);
    assert.deepEqual(output, []);
    console.log(
      'PASS native chat + editable graph + serial dependency and upstream result + five sessions + ' +
        (web ? 'unmodified Web package' : 'real script result') +
        ' + draft edit/undo + isolation + narrow mode',
    );
  } catch (e) {
    console.log(
      'Chat test result',
      JSON.stringify((await observed()).filter((o) => o.example || o.liveExpert)).slice(-1400),
      output,
    );
    console.log(
      'Chat last state',
      (await status()).slice(-720),
      await bar.innerText({ timeout: 1200 }).catch(() => ''),
    );
    console.log(
      'Chat controls',
      (await page.getByRole('button').allInnerTexts()).slice(-29).join('|').slice(0, 460),
    );
    await image('failure').catch(() => {});
    throw e;
  }
}
