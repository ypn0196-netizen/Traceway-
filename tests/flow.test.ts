import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  defaultFlow,
  flowTemplates,
  flowWaves,
  validateFlow,
  wouldCycle,
  type FlowSpec,
} from '../src/shared/flow';
import { expertPlan } from '../src/shared/experts';

test('default flows contain independent editable copies of the role library', () => {
  for (const mode of ['development', 'writing', 'planning', 'review'] as const) {
    const flow = defaultFlow(mode, '交付项目报告', '给出结论');
    assert.deepEqual(validateFlow(flow), flow);
    assert.ok(flow.nodes.every((node) => flowTemplates.some((t) => t.template === node.template)));
    flow.nodes[0]!.needs.push('elsewhere');
    assert.deepEqual(defaultFlow(mode).nodes[0]!.needs, []);
  }
  assert.ok(flowTemplates.some((t) => t.template === 'custom'));
});

test('graph validation rejects ambiguous dependencies, forged authority and excess nodes', () => {
  const flow = defaultFlow('writing', '完成草稿');
  const editor = flow.nodes[0]!;
  const bad = (nodes: unknown, message: RegExp) =>
    assert.throws(() => validateFlow({ ...flow, nodes }), message);
  bad([], /1 到 12/);
  bad(
    Array.from({ length: 13 }, (_, i) => ({ ...editor, key: 'n' + i })),
    /1 到 12/,
  );
  bad([editor, editor], /重复/);
  bad([{ ...editor, key: '-first' }], /编号/);
  bad([{ ...editor, needs: ['absent'] }], /不存在/);
  bad([{ ...editor, needs: [editor.key] }], /自身/);
  bad([editor, { ...editor, key: 'other', needs: [editor.key, editor.key] }], /重复/);
  bad(
    [
      { ...editor, needs: ['other'] },
      { ...editor, key: 'other', needs: [editor.key] },
    ],
    /循环/,
  );
  bad([{ ...editor, template: 'developer' }], /开发模式/);
  bad([{ ...editor, writes: true }], /未授权/);
  bad([{ ...editor, template: 'unknown' }], /未知/);
  bad([{ ...editor, position: { x: Infinity, y: 1 } }], /坐标/);
  bad([{ ...editor, tier: 'extreme' }], /档位/);
  assert.throws(
    () =>
      validateFlow({
        ...flow,
        mode: 'development',
        nodes: [editor, { ...editor, key: 'other' }].map((node) => ({ ...node, template: 'developer' })),
      }),
    /一个/,
  );
});

test('edge direction, coordinates and external request metadata are distinct', () => {
  const flow = defaultFlow('planning', '完成计划', '列出清单');
  assert.equal(wouldCycle(flow.nodes, 'planner', 'architect'), true);
  assert.equal(wouldCycle(flow.nodes, 'architect', 'product'), false);
  assert.equal(wouldCycle(flow.nodes, 'planner', 'planner'), true);
  const stages = (f: FlowSpec) => flowWaves(f.nodes).map((wave) => wave.map((n) => n.key));
  const moved = {
    ...flow,
    nodes: flow.nodes.map((n, i) => ({ ...n, position: { x: -1234 * (i + 1), y: 460 } })),
  };
  assert.deepEqual(stages(validateFlow(moved)), stages(flow));
  const fields = {
    mode: flow.mode,
    goal: flow.goal,
    acceptance: flow.acceptance,
    workflow: JSON.stringify(moved),
  };
  assert.deepEqual(expertPlan(fields).flow, moved);
  for (const mismatched of [{ mode: 'writing' }, { goal: '交付代码' }, { acceptance: '无' }]) {
    assert.throws(() => expertPlan({ ...fields, ...mismatched }), /不一致/);
  }
  assert.throws(() => expertPlan({ ...fields, workflow: '{' }), /JSON/);
});
