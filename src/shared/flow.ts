import type { Mode, Specialist } from './experts';
export type FlowMode = Exclude<Mode, 'auto'>;
export type FlowStep = {
  key: string;
  template: string;
  role: string;
  name: string;
  goal: string;
  needs: string[];
  tier: 'light' | 'strong';
  model?: string;
  position?: { x: number; y: number };
};
export interface FlowSpec {
  mode: FlowMode;
  goal: string;
  acceptance: string;
  nodes: FlowStep[];
}
export interface FlowSelection {
  key: string;
  label: string;
  model: string;
  reason: string;
}

const member = (
  key: string,
  name: string,
  role: string,
  goal: string,
  needs: string[] = [],
  tier: Specialist['tier'] = 'strong',
  extra: Partial<Specialist> = {},
): Specialist => ({ key, template: key, name, role, goal, needs, tier, ...extra });
const roles = {
  architect: member(
    'architect',
    '架构分析',
    '架构师',
    '定位代码入口、边界与依赖，提出最小可行改动，列明沿用的现有能力。',
  ),
  testDesign: member(
    'testDesign',
    '验收设计',
    '测试设计师',
    '写出可复现的测试矩阵，覆盖正常路径、边界、回归与失败场景。指出可使用的现有测试。',
    [],
    'light',
  ),
  developer: member(
    'developer',
    '隔离实现',
    '实现工程师',
    '依据架构和验收设计，修改独立副本中的业务代码并增加回归用例。交付实际文件名、设计取舍和验证缺口。',
    ['architect', 'testDesign'],
    'strong',
    { writes: true },
  ),
  inspector: member(
    'inspector',
    '实现复核',
    '独立审查者',
    '阅读实现后的代码和真实差异，核对需求、性能、错误处理及数据边界，按优先级给出可操作的修改建议。',
    ['developer'],
  ),
  verifier: member(
    'verifier',
    '用例核对',
    '验证工程师',
    '对照验收清单、实际差异与测试文件，列出已覆盖与待实测项目。不要声称已经执行任何没有进程证据的检查。',
    ['developer', 'testDesign'],
    'light',
  ),
  editor: member(
    'editor',
    '内容策划',
    '内容编辑',
    '分析读者、核心信息、文章结构和表达顺序。列出标题、提纲和应删掉的枝节。',
    [],
    'light',
  ),
  researcher: member(
    'researcher',
    '依据核对',
    '资料核对员',
    '只检查提供的材料与可读项目文件。列出可证实的信息、来源位置、矛盾和缺失依据，不补造数字或链接。',
  ),
  author: member(
    'author',
    '撰写初稿',
    '主笔',
    '写出可直接交付给目标读者的完整初稿。保留真实条件和数字，事实不足时明确标注。',
    ['editor', 'researcher'],
  ),
  critic: member(
    'critic',
    '交叉校对',
    '审校编辑',
    '逐项比较初稿和可核实的事实，指出逻辑跳跃、遗漏、夸大或用词歧义，给出具体改法。',
    ['author', 'researcher'],
    'light',
  ),
  final: member(
    'final',
    '定稿',
    '责任编辑',
    '综合初稿与审校意见，直接输出交付正文及必要出处。不要夹带过程说明。',
    ['author', 'critic', 'researcher'],
    'strong',
    { final: true },
  ),
  quality: member(
    'quality',
    '正确性',
    '代码审查者',
    '从错误处理、调用方契约和边界条件复核代码，给出路径、位置、影响及验证方法。',
  ),
  performance: member(
    'performance',
    '性能与并发',
    '性能审查者',
    '检查重复工作、阻塞、内存、并发一致性与取消机制，区分测量结果和推断。',
  ),
  privacy: member(
    'privacy',
    '数据与权限',
    '防护审查者',
    '检查数据最小化、权限边界、敏感数据留存与日志脱敏。提供防护建议和验证条件。',
    [],
    'light',
  ),
  adjudicator: member(
    'adjudicator',
    '汇总结论',
    '审查负责人',
    '合并重复项并核对依据。按阻塞、重要、建议分组，为每项提供文件位置、影响和建议，保留不确定性。',
    ['quality', 'performance', 'privacy'],
    'strong',
    { final: true },
  ),
  product: member(
    'product',
    '目标与范围',
    '产品分析师',
    '梳理用户目标、最小范围、优先级和需要用户决定的关键问题。',
    [],
    'light',
  ),
  planner: member(
    'planner',
    '实施计划',
    '技术负责人',
    '比较方案取舍、拆分交付顺序、标明每一步的验证依据，最后给出一个建议和触发改选的条件。',
    ['product', 'architect', 'testDesign'],
    'strong',
    { final: true },
  ),
};
export const workflows = {
  development: [roles.architect, roles.testDesign, roles.developer, roles.inspector, roles.verifier],
  writing: [roles.editor, roles.researcher, roles.author, roles.critic, roles.final],
  review: [roles.quality, roles.performance, roles.privacy, roles.adjudicator],
  planning: [roles.product, roles.architect, roles.testDesign, roles.planner],
};

function stepOf({ key, template, name, role, goal, tier, needs }: Specialist): FlowStep {
  return { key, template, name, role, goal, tier, needs: [...needs] };
}

export const flowTemplates: FlowStep[] = [
  ...Object.values(roles).map((role) => ({ ...stepOf(role), needs: [] })),
  {
    key: 'custom',
    template: 'custom',
    name: '自定义节点',
    role: '协作专家',
    goal: '根据目标和上游材料交付结果。',
    needs: [],
    tier: 'strong',
  },
];

export function defaultFlow(mode: FlowMode, goal = '', acceptance = ''): FlowSpec {
  return { mode, goal, acceptance, nodes: workflows[mode].map(stepOf) };
}

export function flowWaves<T extends FlowStep>(nodes: T[]): T[][] {
  const waves: T[][] = [];
  const completed = new Set<string>();
  while (completed.size < nodes.length) {
    const wave = nodes.filter(
      (node) => !completed.has(node.key) && node.needs.every((key) => completed.has(key)),
    );
    if (!wave.length) throw Error('节点依赖中存在循环、重复编号或无效前驱。');
    waves.push(wave);
    for (const node of wave) completed.add(node.key);
  }
  return waves;
}

export function wouldCycle(nodes: FlowStep[], from: string, to: string): boolean {
  const byKey = new Map(nodes.map((node) => [node.key, node]));
  const seen = new Set<string>();
  const queue = [from];
  while (queue.length) {
    const key = queue.pop()!;
    if (key === to) return true;
    if (seen.has(key)) continue;
    seen.add(key);
    queue.push(...(byKey.get(key)?.needs || []));
  }
  return false;
}

function record(raw: unknown, allowed: string[], label: string): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw Error(label + '格式错误。');
  if (Object.keys(raw).some((key) => !allowed.includes(key))) throw Error(label + '含有未授权的字段。');
  return raw as Record<string, unknown>;
}

function field(value: unknown, label: string, max: number, allowEmpty = false): string {
  if (
    typeof value !== 'string' ||
    value.length > max ||
    (!allowEmpty && !value.trim()) ||
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value)
  ) {
    throw Error(label + '内容无效，最多允许 ' + max + ' 个字符。');
  }
  return value.trim();
}

function nodeKey(value: unknown): string {
  if (
    typeof value !== 'string' ||
    !/^[A-Za-z][A-Za-z0-9_]{0,23}$/.test(value) ||
    Object.hasOwn(Object.prototype, value)
  ) {
    throw Error('节点编号须以字母开头，最多 24 个字母、数字或下划线，且不能使用保留名称。');
  }
  return value;
}

export function validateFlow(raw: unknown): FlowSpec {
  const spec = record(raw, ['mode', 'goal', 'acceptance', 'nodes'], '工作流');
  const mode = spec.mode;
  if (mode !== 'development' && mode !== 'planning' && mode !== 'review' && mode !== 'writing')
    throw Error('工作流模式无效。');
  const goal = field(spec.goal, '工作流目标', 2400, true);
  const acceptance = field(spec.acceptance, '验收条件', 1800, true);
  if (!Array.isArray(spec.nodes) || spec.nodes.length < 1 || spec.nodes.length > 12)
    throw Error('请设置 1 到 12 个节点。');
  const keys = new Set<string>();
  let writer = false;
  const nodes = spec.nodes.map((rawStep): FlowStep => {
    const step = record(
      rawStep,
      ['key', 'template', 'role', 'name', 'goal', 'needs', 'tier', 'model', 'position'],
      '节点',
    );
    const key = nodeKey(step.key);
    if (keys.has(key)) throw Error('节点编号重复：' + key);
    keys.add(key);
    const template = field(step.template, '角色模板', 40);
    if (template !== 'custom' && !Object.hasOwn(roles, template)) throw Error('未知的角色模板：' + template);
    if (template === 'developer') {
      if (mode !== 'development' || writer) throw Error('只有开发模式可包含一个写入隔离副本的实现节点。');
      writer = true;
    }
    const role = field(step.role, '角色', 120);
    const name = field(step.name, '节点名称', 120);
    if (/[\r\n]/.test(role + name)) throw Error('角色和节点名称须为单行文本。');
    const goal = field(step.goal, '节点任务', 2400);
    const tier = step.tier;
    if (tier !== 'light' && tier !== 'strong') throw Error('节点模型档位无效。');
    if (!Array.isArray(step.needs) || step.needs.length > 11) throw Error('前驱节点列表无效：' + key);
    const needs = step.needs.map(nodeKey);
    if (needs.includes(key)) throw Error('节点不能依赖自身：' + key);
    if (new Set(needs).size !== needs.length) throw Error('前驱节点重复：' + key);
    const node: FlowStep = { key, template, role, name, goal, needs, tier };
    if (step.model !== undefined) {
      const model = field(step.model, '模型标识', 300, true);
      if (model === 'default' || /[\r\n]/.test(model))
        throw Error('请选择目录中的实际模型，或留空以按档位分配。');
      if (model) node.model = model;
    }
    if (step.position !== undefined) {
      const { x, y } = record(step.position, ['x', 'y'], '节点坐标');
      if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y))
        throw Error('节点坐标必须是有限数字。');
      node.position = { x, y };
    }
    return node;
  });
  for (const node of nodes) {
    for (const key of node.needs)
      if (!keys.has(key)) throw Error('节点 ' + node.key + ' 引用了不存在的前驱 ' + key + '。');
  }
  flowWaves(nodes);
  return { mode, goal, acceptance, nodes };
}
