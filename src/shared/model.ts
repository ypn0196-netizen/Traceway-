export const kinds = ['request', 'exception', 'build', 'console', 'slow', 'resource', 'feedback'] as const;
export type Kind = (typeof kinds)[number];
export type Level = 'P0' | 'P1' | 'P2' | 'P3';
export const states = ['open', 'working', 'checking', 'resolved', 'muted'] as const;
export type Stage = (typeof states)[number];
export const stageNames: Record<Stage, string> = {
  open: '待处理',
  working: '处理中',
  checking: '待验证',
  resolved: '已解决',
  muted: '已忽略',
};
export const kindNames: Record<Kind, string> = {
  request: '接口异常',
  exception: '运行异常',
  build: '构建失败',
  console: '控制台',
  slow: '慢请求',
  resource: '资源异常',
  feedback: '页面反馈',
};
export const levelNames: Record<Level, string> = { P0: '紧急', P1: '高', P2: '中', P3: '低' };
export const channels = ['extension', 'sdk', 'paste', 'manual', 'demo', 'cli'] as const;
export type Channel = (typeof channels)[number];
export interface Frame {
  file: string;
  line: number;
  column?: number;
  fn?: string;
}
export interface Crumb {
  at: number;
  kind: 'click' | 'navigation' | 'request' | 'interaction';
  label: string;
}
export interface Observation {
  uid: string;
  at: number;
  capturedAt?: number;
  channel: Channel;
  kind: Kind;
  page: string;
  message: string;
  url?: string;
  method?: string;
  status?: number;
  duration?: number;
  trace?: string;
  fields?: string[];
  frames: Frame[];
  crumbs: Crumb[];
  interaction?: string;
  element?: string;
  layout?: string;
  related?: string;
  expected?: string;
  ok?: boolean;
}
export interface Rule {
  id: string;
  name: string;
  match: { kind?: Kind; status?: number; path?: string; contains?: string };
  level?: Level;
  hint: string;
  verify?: string;
  owner?: string;
  disabled?: boolean;
  fromFile?: boolean;
}
export interface Activity {
  at: number;
  text: string;
  type: 'change' | 'comment' | 'new' | 'regression' | 'success' | 'check';
}
export interface Check {
  since: number;
  confirmation?: { at: number; text: string };
  before: Observation;
  after?: Observation;
  outcome: 'watching' | 'passed' | 'failed' | 'confirmed';
}
export interface Ticket {
  id: string;
  fingerprint: string;
  state: Stage;
  count: number;
  first: number;
  last: number;
  occurrences: Observation[];
  log: Activity[];
  check?: Check;
  anchor?: { file: string; line: number };
}
export interface SearchHit {
  file: string;
  line: number;
  label: string;
  via: '文件' | '路由' | '调用' | '符号' | '文本' | '标记';
}
export interface Summary {
  id: string;
  state: Stage;
  title: string;
  message: string;
  kind: Kind;
  level: Level;
  last: number;
  first: number;
  count: number;
  file?: string;
  path?: string;
  page?: string;
  status?: number;
  owner?: string;
  times: number[];
  regression: boolean;
}
export interface Location {
  file: string;
  line: number;
  column?: number;
  role: 'stack' | 'origin' | 'handler' | 'literal' | 'callee' | 'element' | 'candidate' | 'manual';
  label: string;
  basis: string;
  certainty: 'observed' | 'matched' | 'possible' | 'manual';
  changed?: boolean;
  symbol?: string;
}
export interface Finding {
  headline: string;
  explanation: string;
  steps: string[];
  verify: string;
  rule?: Rule;
  level: Level;
}
export interface Detail extends Summary {
  event: Observation;
  samples: Observation[];
  locations: Location[];
  startAt: number;
  related: Array<{ id: string; title: string; reason: string }>;
  finding: Finding;
  log: Activity[];
  check?: Check;
  brief: string;
  anchor?: Ticket['anchor'];
}
export interface Snippet {
  file: string;
  at: number;
  first: number;
  lines: string[];
  total: number;
  editor: string;
  shifted?: boolean;
}
export interface EditLine {
  kind: 'add' | 'remove' | 'same';
  text: string;
  oldNo?: number;
  newNo?: number;
}
export interface Changes {
  mode: 'working' | 'commit';
  commit?: { hash: string; date: string; title: string };
  plus: number;
  minus: number;
  parts: number;
  near: boolean;
  truncated: boolean;
  lines: EditLine[];
  why?: string;
}
export interface Project {
  id: string;
  title: string;
  root: string;
  demo: boolean;
  nativeId?: string;
  detached?: boolean;
  discovered?: boolean;
  indexed: number;
  files: number;
  routes: number;
  modified: number;
  notices: string[];
  activePages: string[];
}
export interface Board {
  project: Project;
  projects: Project[];
  entries: Summary[];
  rules: Rule[];
  revision: number;
  demoFixed: boolean;
  browser: boolean;
  dsh: boolean;
}
export interface Action {
  type: 'state' | 'note';
  state?: Stage;
  text?: string;
  version?: number;
}
export const demoKey = 'playground';
export const defaultPort = 18765;
