// Traceway project IDs are derived from directories. A DSH workspace ID is a separate, host-owned identity.
export interface WorkspaceRow {
  id: string;
  path: string;
  title: string;
  count: number;
  project?: string;
  missing?: boolean;
  updated: number;
}
export interface NativeThread {
  session: string;
  title: string;
  updated: number;
  archived: boolean;
  pinned: boolean;
  running: boolean;
  blank: boolean;
  workspace?: string;
  role?: string;
  task?: string;
}
export interface Directory {
  enabled: boolean;
  message?: string;
  items: WorkspaceRow[];
  selected?: string;
  sessions: NativeThread[];
  actions: NativeAction[];
  companion: boolean;
}
export const nativeNames = {
  register: '在 DSH 添加项目',
  rename: '重命名 DSH 项目',
  remove: '从 DSH 移除项目',
  up: '上移项目',
  down: '下移项目',
  new: '新建 DSH 会话',
  title: '重命名 DSH 会话',
  pin: '在 DSH 置顶',
  unpin: '取消 DSH 置顶',
  archive: '在 DSH 归档',
  restore: '从 DSH 恢复',
  earlier: '上移会话',
  later: '下移会话',
} as const;
export type NativeAction = keyof typeof nativeNames;
export interface HandoffDraft {
  id: string;
  session: string;
  project: string;
  title: string;
  text: string;
  at: number;
}
export interface DockCard {
  type: 'issue' | 'requirement' | 'work' | 'draft' | 'brief' | 'chat';
  ref: string;
  title: string;
  detail: string;
  quote: string;
}
export interface DockData {
  session: string;
  workspace: string;
  project?: string;
  url: string;
  cards: DockCard[];
  running: boolean;
}
export interface HandoffSeed {
  title: string;
  text: string;
  target?: string;
  source?: string;
  afterSent?: (session: string) => void;
}
export interface DeliveryRecord {
  id: string;
  session: string;
  project: string;
  title: string;
  at: number;
  state: 'queued' | 'running' | 'done' | 'failed' | 'uncertain';
  output?: string;
  reason?: string;
  finished?: number;
}
