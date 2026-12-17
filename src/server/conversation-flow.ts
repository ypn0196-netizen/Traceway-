import { randomUUID } from 'node:crypto';
import type { Traceway } from './service';
import type { Fields, ProfileChoice, EngineeringSettings } from '../shared/engineering';
import { defaultFlow, flowWaves, validateFlow, type FlowSpec, type FlowSelection } from '../shared/flow';
import { modes, classifyWork } from '../shared/experts';
import type { ChatPlan } from '../shared/conversation';
import { validate, object, InputError } from './input';
import { likelySecret, safeText } from './engineering/local';

export interface PendingFlow {
  ui: ChatPlan;
  fields: Fields;
  hash: string;
}

function check(raw: unknown) {
  try {
    const flow = validateFlow(raw);
    validate(flow.goal.length >= 2, '请先填写本次流程要交付的目标。');
    for (const s of [flow.goal, flow.acceptance, ...flow.nodes.flatMap((n) => [n.role, n.name, n.goal])])
      validate(!likelySecret(s), '目标、角色或节点任务中可能含有凭据，请先移除。');
    validate(
      flow.nodes.every(
        (n) => !n.position || (Math.abs(n.position.x) <= 50000 && Math.abs(n.position.y) <= 50000),
      ),
      '节点位置过远，请自动整理后再保存。',
    );
    return flow;
  } catch (e) {
    throw new InputError(safeText((e as Error).message, 190) || '工作流内容不完整。');
  }
}

// Scope automatic choices to the project mapping or the current provider.
// Names are hints. Only catalog entries can become real session selections.
export function resolveModels(
  flow: FlowSpec,
  choices: ProfileChoice[],
  settings: EngineeringSettings,
  sessionModel?: string,
) {
  const profiles = choices.filter((c) => c.id.includes('/') && c.id.length <= 300);
  const current = sessionModel?.replace(' / ', '/');
  const favorite = profiles.find((c) => c.id === current) || profiles.find((c) => c.preferred);
  const provider = current?.includes('/') ? current.split('/')[0] : favorite?.id.split('/')[0];
  const pool = provider
    ? profiles.filter((c) => c.id.split('/')[0] === provider)
    : new Set(profiles.map((c) => c.id.split('/')[0])).size > 1
      ? []
      : profiles;
  const selections: FlowSelection[] = [];
  const nodes = flow.nodes.map((n) => {
    const fixed = n.model || (settings.routing ? (n.tier === 'strong' ? settings.strong : settings.light) : '');
    const wantsCode = ['developer', 'architect', 'inspector', 'quality', 'performance', 'privacy'].includes(
      n.template,
    );
    const vision = /图片|截图|视觉|看图|图像/.test(n.name + n.goal);
    const code = (m: ProfileChoice) => /coder|codex|代码|编程|code[- .]/i.test(m.id + ' ' + m.label);
    const reason = (m: ProfileChoice) =>
      m.reasoning || /(?:reasoning|reasoner|thinking|推理|深度)/i.test(m.id + ' ' + m.label);
    const score = (m: ProfileChoice) =>
      (m === favorite ? 2 : 0) +
      (vision && m.vision ? 12 : 0) +
      (wantsCode && code(m) ? 6 : 0) +
      (n.tier === 'strong' && reason(m) ? 5 : 0) +
      (n.tier === 'light' && !reason(m) ? 3 : 0);
    const choice = fixed
      ? profiles.find((c) => c.id === fixed)
      : [...pool].sort((a, b) => score(b) - score(a))[0];
    validate(!fixed || choice, '「' + n.role + '」选中的模型已不在 DSH 目录，请重新选择。', 409);
    const basis = !choice
      ? profiles.length
        ? '无法确定当前会话的模型提供方，请手动选定模型。'
        : '当前宿主未提供可选模型，仅供编排'
      : n.model
        ? '此节点已单独指定'
        : settings.routing
          ? n.tier === 'strong'
            ? '沿用项目的复杂任务模型'
            : '沿用项目的轻量任务模型'
          : profiles.length === 1
            ? '当前 DSH 仅提供此模型'
            : vision && choice.vision
              ? '任务涉及图片，优先选择支持图像输入的模型'
              : wantsCode && code(choice)
                ? '代码分工优先匹配编程模型'
                : n.tier === 'strong' && reason(choice)
                  ? '此节点需要综合判断，优先选择推理模型'
                  : n.tier === 'light' && !reason(choice)
                    ? '整理或核对任务优先使用常规模型'
                    : choice.id === current
                      ? '沿用当前会话模型'
                      : choice.preferred
                        ? '沿用 DSH 默认模型'
                        : '按当前目录中可用的模型分配';
    selections.push({
      key: n.key,
      label: choice?.label || '宿主未提供',
      model: choice?.id || '',
      reason: basis,
    });
    return { ...n, ...(choice ? { model: choice.id } : {}) };
  });
  return { effective: { ...flow, nodes }, selections };
}

export function flowFromChat(raw: Record<string, unknown>, previous?: ChatPlan): FlowSpec {
  const goal = typeof raw.goal === 'string' ? raw.goal.trim() : '';
  const acceptance = typeof raw.acceptance === 'string' ? raw.acceptance.trim() : '';
  let draft: FlowSpec;
  if (raw.action === 'plan') {
    draft = defaultFlow(classifyWork(goal, raw.mode), goal, acceptance);
  } else {
    validate(
      raw.action === 'edit' && previous && raw.planId === previous.id,
      '分工预览已变化，请先用 traceway_chat 的 flow 读取当前编排。',
      409,
    );
    draft = structuredClone(previous.flow);
  }
  if (goal) draft.goal = goal;
  if (typeof raw.acceptance === 'string') draft.acceptance = acceptance;
  if (raw.changes !== undefined) {
    validate(Array.isArray(raw.changes) && raw.changes.length <= 28, '一次最多调整 28 项。');
    for (const item of raw.changes) {
      const op = object(item),
        node = draft.nodes.find((n) => n.key === op.key);
      validate(
        Object.keys(op).every((k) =>
          ['op', 'key', 'role', 'name', 'goal', 'model', 'tier', 'needs'].includes(k),
        ),
        '调整节点只支持名称、职责、模型和前置关系。',
      );
      validate(
        (op.tier === undefined || op.tier === 'strong' || op.tier === 'light') &&
          (op.needs === undefined || Array.isArray(op.needs)) &&
          ['key', 'name', 'role', 'goal', 'model'].every(
            (k) => op[k] === undefined || typeof op[k] === 'string',
          ),
        '请核对节点参数类型。',
      );
      if (op.op === 'add') {
        validate(
          !node && typeof op.key === 'string' && typeof op.role === 'string' && typeof op.goal === 'string',
          '新增节点请提供唯一 key、role 和 goal。',
        );
        draft.nodes.push({
          template: 'custom',
          key: op.key,
          role: op.role,
          name: String(op.name || op.role),
          goal: op.goal,
          needs: Array.isArray(op.needs) ? op.needs : [],
          tier: op.tier === 'light' ? 'light' : 'strong',
          ...(op.model ? { model: String(op.model) } : {}),
          ...(draft.nodes.some((n) => n.position)
            ? {
                position: {
                  x: Math.min(...draft.nodes.map((n) => n.position?.x || 0)),
                  y: Math.max(...draft.nodes.map((n) => n.position?.y || 0)) + 160,
                },
              }
            : {}),
        });
      } else {
        validate(node, '节点不存在，请重新查看编排。');
        if (op.op === 'remove') {
          draft.nodes = draft.nodes.filter((n) => n !== node);
          for (const n of draft.nodes) n.needs = n.needs.filter((k) => k !== node.key);
        } else if (op.op === 'update') {
          if (op.role !== undefined) node.role = String(op.role);
          if (op.name !== undefined) node.name = String(op.name);
          if (op.goal !== undefined) node.goal = String(op.goal);
          if (op.tier === 'strong' || op.tier === 'light') node.tier = op.tier;
          if (typeof op.model === 'string') node.model = op.model;
          if (op.needs !== undefined) {
            validate(Array.isArray(op.needs), '前置节点应为编号列表。');
            node.needs = op.needs;
          }
        } else throw new InputError('未知的编排调整。');
      }
    }
  }
  return check(draft);
}
export async function prepareFlow(
  s: Traceway,
  id: string,
  session: string,
  raw: unknown,
): Promise<PendingFlow> {
  const flow = check(raw);
  const engine = s.engine;
  const choices = (await engine.host?.models(true)) || [];
  const { effective, selections } = resolveModels(
    flow,
    choices,
    engine.settings(id),
    engine.host?.routeFor?.(session),
  );
  const fields: Fields = {
    mode: flow.mode,
    goal: flow.goal,
    acceptance: flow.acceptance,
    session,
    target: '.',
    dispatch: false,
    workflow: JSON.stringify(effective),
  };
  const preview = await engine.settle(
    await engine.start(id, 'teamwork', fields, 'chat-preview:' + randomUUID()),
  );
  validate(
    preview.status === 'done' && preview.proposed === 'confirm-team' && preview.version && preview.table,
    safeText(preview.text, 160) || '分工预览未完成，未启动专家。',
  );
  const ui: ChatPlan = {
    id: randomUUID(),
    flow,
    selections,
    goal: flow.goal,
    acceptance: flow.acceptance,
    mode: modes[flow.mode],
    updated: preview.started,
    waves: flowWaves(flow.nodes).map((w) =>
      w.map((n) => ({
        name: n.role,
        task: n.goal,
        model: selections.find((d) => d.key === n.key)!.label,
        write: n.template === 'developer',
      })),
    ),
    executable:
      !!engine.host?.canGuard &&
      !!engine.host.canRoute &&
      !!s.options.channel?.info().connected &&
      selections.every((m) => !!m.model),
  };
  return { ui, fields, hash: preview.version };
}
export function describeFlow(plan?: ChatPlan) {
  if (!plan) return '当前会话没有待确认的编排。用 traceway_canvas 的 plan 生成初稿，未经本人确认不能启动。';
  return JSON.stringify({
    planId: plan.id,
    mode: plan.flow.mode,
    goal: plan.goal,
    acceptance: plan.acceptance,
    nodes: plan.flow.nodes.map((n) => ({
      key: n.key,
      role: n.role,
      name: n.name,
      goal: n.goal.slice(0, 180),
      needs: n.needs,
      tier: n.tier,
      selectedModel: plan.selections.find((m) => m.key === n.key)?.model,
    })),
    submitted: false,
  });
}
