// Shared contracts for desktop tools. Only public, bounded, project-scoped results cross this boundary.
import type { FlowSpec } from './flow';

export const toolLabels = {
  teamwork: '专家协作',
  doctor: '项目体检',
  verify: '运行检查',
  review: '提交前审查',
  compare: '多方案对比',
  prd: '需求拆解',
  journey: '页面走查',
  logs: '日志回溯',
  load: '接口与性能',
  packages: '依赖与许可',
  mock: '模拟数据',
  mask: '数据脱敏',
  diagram: '架构与时序图',
  summary: '周报与发版',
  community: '社区巡检',
  archive: '资料归档',
  habits: '复盘与偏好',
  settings: '模型与保护',
  scaffold: '代码模板',
  contract: '接口契约',
  handoff: '会话交接',
  prompt: '结构化提问',
  activity: '任务与用量',
  memory: '项目决定',
} as const;
export type ToolId = keyof typeof toolLabels;
export type Fields = Record<string, string | boolean | number>;
export interface Finding {
  severity: 'block' | 'warn' | 'info';
  file: string;
  line?: number;
  reason: string;
}
export interface ChangedPath {
  path: string;
  added: number;
  deleted: number;
  binary?: boolean;
  oversized?: boolean;
}
export interface ChangeTurn {
  session: string;
  turn: number;
  seq: number;
  at: number;
  files: ChangedPath[];
  total: number;
  partial: boolean;
  key: string;
}
export type CheckState = 'running' | 'done' | 'attention' | 'failed' | 'cancelled';
export interface EvidenceFile {
  name: string;
  label: string;
  bytes: number;
  kind: 'png' | 'text' | 'file';
}
export interface Report {
  originSession?: string;
  turnSeq?: number;
  verification?: 'current' | 'stale' | 'unknown';
  replay?: Fields;
  plan?: { mode: string; steps: string[][]; estimatedCalls: number; flow?: FlowSpec };
  audit?: { high: number; complete: boolean; stage?: string };
  id: string;
  tool: ToolId;
  title: string;
  started: number;
  finished?: number;
  status: CheckState;
  progress: string;
  text: string;
  metrics?: { label: string; value: string }[];
  table?: { headers: string[]; rows: string[][] };
  files: EvidenceFile[];
  source?: string;
  version?: string;
  target?: string;
  session?: string;
  doc?: string;
  tasks?: string[];
  nodes?: { id: string; label: string }[];
  edges?: { a: string; b: string; label: string }[];
  draft?: string;
  reference?: string;
  model?: string;
  proposed?: string;
  options?: {
    nodeKey?: string;
    label: string;
    status: string;
    summary: string;
    session?: string;
    directory?: string;
    model?: string;
    time?: number;
    passed?: boolean;
    changed?: string[];
  }[];
}
export type ProfileChoice = {
  id: string;
  label: string;
  reasoning?: boolean;
  vision?: boolean;
  preferred?: boolean;
};
export interface EngineeringSettings {
  guard: boolean;
  gate: boolean;
  aiGate: boolean;
  blockHigh: boolean;
  routing: boolean;
  light: string;
  strong: string;
  autoCheck: boolean;
  autoReview: boolean;
  autoAudit: boolean;
  allowExternalAudit: boolean;
  approvals: Record<string, string>;
  preferredCheck: string;
}
export const defaults: EngineeringSettings = {
  guard: false,
  gate: false,
  aiGate: false,
  blockHigh: false,
  routing: false,
  light: '',
  strong: '',
  autoCheck: false,
  autoReview: false,
  autoAudit: false,
  allowExternalAudit: false,
  approvals: {},
  preferredCheck: 'test',
};
export interface ProjectTarget {
  path: string;
  name: string;
  manager: string;
  node: string;
  checks: { id: string; command: string; hash: string }[];
  locks: string[];
  installed: boolean;
  signature: string;
  devServer?: string;
}
export interface EngineeringState {
  project: string;
  targets: ProjectTarget[];
  recent: Report[];
  changes: ChangeTurn[];
  settings: EngineeringSettings;
  ports?: number[];
  host: boolean;
  canGuard: boolean;
  canRoute: boolean;
  runtime: string;
  integrations: Record<string, boolean>;
  suggestions: { label: string; count: number; rule: string }[];
  decisions: Decision[];
  feedback: string[];
  activity: UsageRow[];
  live: { title: string; state: string; id: string }[];
  location: string;
  desktop?: boolean;
  checklist: {
    id: string;
    title: string;
    done: number;
    total: number;
    ready: boolean;
    items: { title: string; state: string; task?: string }[];
  }[];
}
export interface Decision {
  id: string;
  title: string;
  body: string;
  at: number;
  source: string;
  active: boolean;
}
export interface UsageRow {
  day: string;
  model: string;
  calls: number;
  input: number;
  output: number;
  cached: number;
  written: number;
}
export const checkLabels: Record<string, string> = {
  test: '单元测试',
  typecheck: '类型检查',
  lint: '代码规范',
  'test:unit': '单元测试',
  'test:e2e': '端到端测试',
  bench: '性能基准',
  benchmark: '性能基准',
  build: '构建',
  check: '综合检查',
};
export function selectRoute(mode: string, goal: string) {
  if (mode === 'light' || mode === 'strong') return mode;
  if (
    /架构|数据迁移|重构|并发|性能|安全|审查|算法|冲突|索引优化|architecture|migrat|refactor|review|algorithm|concurren|security/i.test(
      goal,
    ) ||
    goal.length > 380
  )
    return 'strong';
  if (
    /文案|错字|翻译|拼写|格式化|正则|命名|注释|typo|copywriting|format|rename|regex/i.test(goal) ||
    goal.length < 65
  )
    return 'light';
  return 'strong';
}
export function preferenceCandidates(notes: string[]) {
  const rules: [string, RegExp, string][] = [
    [
      '类型约束',
      /\bany\b|类型安全|类型过宽/i,
      '新增 TypeScript 代码优先使用明确类型。外部输入用 unknown 并先校验，避免通过 any 跳过检查。',
    ],
    [
      '解释意图',
      /注释|可读性|看不懂|难懂/,
      '在容易误解的业务分支说明原因和约束，避免给显而易见的代码重复写注释。',
    ],
    [
      '回归验证',
      /漏测|没测|忘.*测|回归|未验证|缺少测试/,
      '修复问题时补一个能复现原问题的测试，交付时列出实际结果和未验证项。',
    ],
    [
      '边界处理',
      /空值|边界|异常处理|超时|重复提交|幂等/,
      '检查空值、异常返回和重复操作。给出处理策略与对应测试。',
    ],
    ['控制范围', /改多|无关|范围|顺手改|过度设计/, '只改与目标直接相关的文件，额外优化先列为建议。'],
    ['界面一致', /组件|不统一|样式|布局|窄屏/, '优先复用已有组件与样式，检查窄屏、长文本和键盘操作。'],
  ];
  return rules
    .map(([label, re, rule]) => ({ label, count: notes.filter((s) => re.test(s)).length, rule }))
    .filter((r) => r.count)
    .sort((a, b) => b.count - a.count);
}
