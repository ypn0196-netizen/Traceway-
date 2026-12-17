export const roleNames = {
  guide: '方案顾问',
  diagnose: '复现与定位',
  impact: '架构与影响',
  implement: '修复实现',
  review: '独立审查',
  test: '回归验证',
};
export type Role = keyof typeof roleNames;
export const roles = Object.keys(roleNames) as Role[];
export const workflowNames = { ask: '只读分析', fix: '修复并验证', team: '多 Agent 协作' } as const;
export type Strategy = keyof typeof workflowNames;
export const duties: Record<Role, string> = {
  guide: '只读。先回答用户最关心的问题，引用具体源码，说明不确定性和可选方案，不改动项目。',
  diagnose: '只读。沿操作顺序和实际堆栈复现或推演，给出最早可证实的失败点、反例与最小复现步骤。不得修改文件。',
  impact:
    '只读。独立检查接口、调用关系、近期变更与既有约定，指出受影响模块、应复用的实现及风险。不得修改文件。',
  implement:
    '你是本任务唯一的实现者。核实上游判断，按验收目标做最小改动，补回归用例。保留现有未提交工作，不提交、不推送。说明实际改动与边界。',
  review:
    '只读。独立检查实际变更、原始需求和边界条件。逐项给出文件行号和严重性，存在阻塞时退回实现。不得改代码。',
  test: '独立验证。按验收条件执行适用的测试或复现步骤，记录实际命令、退出状态和观察结果。不得修改项目源码。未能验证时明确说明缺口。',
};
export function planFor(mode: Strategy): { role: Role; needs: Role[] }[] {
  if (mode === 'ask') return [{ role: 'guide', needs: [] }];
  if (mode === 'fix')
    return [
      { role: 'implement', needs: [] },
      { role: 'test', needs: ['implement'] },
    ];
  return [
    { role: 'diagnose', needs: [] },
    { role: 'impact', needs: [] },
    { role: 'implement', needs: ['diagnose', 'impact'] },
    { role: 'review', needs: ['implement'] },
    { role: 'test', needs: ['implement'] },
  ];
}
export const jobNames = {
  ready: '可领取',
  waiting: '等待上游',
  running: '执行中',
  blocked: '需补充',
  failed: '未通过',
  done: '已交付',
  stopped: '已停止',
} as const;
export type JobState = keyof typeof jobNames;
export type WorkState = 'ready' | 'running' | 'blocked' | 'review' | 'accepted' | 'stopped';
export const workNames: Record<WorkState, string> = {
  ready: '待执行',
  running: '协作中',
  blocked: '需处理',
  review: '待验收',
  accepted: '已验收',
  stopped: '已停止',
};
export interface Guideline {
  id: string;
  title: string;
  body: string;
  roles: Role[];
  path: string;
  keywords: string[];
  disabled: boolean;
  fromFile: boolean;
}
export interface RequestSpec {
  origin?: { session: string; title: string };
  discussion?: string;
  goal: string;
  acceptance: string;
  constraints: string;
  strategy: Strategy;
  tickets: string[];
  files: string[];
  skipRules: string[];
  excludeFiles: string[];
  snippets: boolean;
  autoFind: boolean;
  references: string[];
}
export interface ContextFile {
  file: string;
  line: number;
  via: string;
  selected: boolean;
}
export interface Packet {
  input: RequestSpec;
  body: string;
  paths: ContextFile[];
  rules: Guideline[];
  related: string[];
  warnings: string[];
  digest: string;
  references: { id: string; title: string; excerpt: string }[];
}
export type Outcome = 'done' | 'blocked' | 'failed';
export interface Submission {
  outcome: Outcome;
  summary: string;
  files: string[];
  evidence: string[];
  question: string;
}
export interface Job {
  role: Role;
  needs: Role[];
  status: JobState;
  attempt: number;
  owner?: string;
  sessionId?: string;
  runId?: string;
  started?: number;
  finished?: number;
  result?: Submission;
  progress?: string;
}
export interface Update {
  at: number;
  kind: 'human' | 'status' | 'result' | 'message';
  recipient?: Role;
  text: string;
  role?: Role;
}
export interface Work {
  id: string;
  created: number;
  updated: number;
  state: WorkState;
  mode: 'external' | 'dsh';
  packet: Packet;
  jobs: Job[];
  history: Update[];
  approved?: string;
  baseline?: string;
  lastCheck?: FileComparison;
}
export interface FileComparison {
  at: number;
  indexedAt: number;
  count: number;
  warnings: string[];
  rows: { file: string; status: '新增' | '修改' | '移出索引'; inScope: boolean }[];
}
export type WorkSummary = Pick<Work, 'id' | 'created' | 'updated' | 'state' | 'mode'> & {
  title: string;
  tickets: string[];
  strategy: Strategy;
  done: number;
  total: number;
  waiting: string;
};
export interface HostInfo {
  connected: boolean;
  model?: string;
  reason?: string;
}
export interface Studio {
  peerMessages?: boolean;
  host: HostInfo;
  rules: Guideline[];
  autoInject: boolean;
  work: WorkSummary[];
  warnings: string[];
}
export const layerNames = {
  ui: '界面与调用',
  api: '接口',
  service: '服务与业务',
  data: '数据与模型',
  common: '共享与工具',
  test: '测试',
};
export type Layer = keyof typeof layerNames;
export interface CodePoint {
  id: string;
  label: string;
  layer: Layer;
  file?: string;
  line?: number;
  module: string;
  symbols: string[];
  changed: boolean;
  tickets: string[];
}
export interface Link {
  from: string;
  to: string;
  kind: 'import' | 'request' | 'handle' | 'call';
  label: string;
  line?: number;
}
export interface Blueprint {
  points: CodePoint[];
  links: Link[];
  partial: boolean;
}
export function projectArea(graph: Blueprint, ids: string[], radius = 1, cap = 60) {
  const selected = new Set(ids),
    links = new Set<Link>();
  for (let i = 0; i < Math.min(4, radius) && selected.size < cap; i++) {
    const frontier = new Set(selected);
    for (const edge of graph.links) {
      if (!frontier.has(edge.from) && !frontier.has(edge.to)) continue;
      if (selected.size >= cap && !(selected.has(edge.from) && selected.has(edge.to))) continue;
      links.add(edge);
      selected.add(edge.from);
      selected.add(edge.to);
    }
  }
  return { points: graph.points.filter((p) => selected.has(p.id)), links: [...links] };
}

export function formatRules(rules: Guideline[], role?: Role, budget = 3600) {
  let remaining = budget;
  const lines: string[] = [];
  for (const rule of rules) {
    if (role && rule.roles.length && !rule.roles.includes(role)) continue;
    const item = '- [' + rule.title + '] ' + rule.body;
    if (item.length > remaining) {
      lines.push('另有规则超出上下文预算，请调用 traceway_rules 分页查阅。');
      break;
    }
    lines.push(item);
    remaining -= item.length + 1;
  }
  return lines.join('\n');
}

export function delivery(packet: Packet, role: Role) {
  const ruleText = formatRules(
    packet.rules.filter((r) => !packet.input.skipRules.includes(r.id)),
    role,
  );
  return [
    '## 你的分工 · ' + roleNames[role],
    duties[role],
    packet.body,
    ruleText && '## 本次适用的项目约定\n' + ruleText,
  ]
    .filter(Boolean)
    .join('\n\n');
}
