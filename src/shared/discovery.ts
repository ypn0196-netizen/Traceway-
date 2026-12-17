export interface Turn {
  id: string;
  at: number;
  who: 'user' | 'assistant' | 'guide';
  body: string;
  source?: string;
}
export interface Thread {
  id: string;
  title: string;
  updated: number;
  group: string;
  tags: string[];
  starred: boolean;
  archived: boolean;
  source: 'dsh' | 'local' | 'paste';
  session?: string;
  cursor?: number;
  more?: boolean;
  turns: Turn[];
  memo: string;
  imported?: number;
  hostTime?: number;
  hostTitle?: string;
  localTitle?: boolean;
  lastSync?: number;
}
export type ThreadHeading = Omit<Thread, 'turns' | 'cursor'> & { count: number; excerpt: string };
export interface SourceLine extends Turn {
  thread: string;
  title: string;
}
export const fields = [
  ['people', '谁会使用，通常在什么情况下用？', '例如，买家在手机上付款时。'],
  ['pain', '现在最不方便的地方是什么？', '例如，支付失败后，刚填好的信息全部丢了。'],
  ['result', '你希望完成后会发生什么？', '描述看得见的变化，可以分行写。'],
  ['checks', '怎样才算做好了？', '可以给出一个成功例子，再给出一个失败例子。'],
  ['limits', '这次先不做什么，有哪些限制？', '例如，只改结算页，保持原有接口不变。'],
] as const;
export type AnswerKey = (typeof fields)[number][0];
export interface Slice {
  id: string;
  title: string;
  goal: string;
  acceptance: string;
  taskId?: string;
}
export interface SpecContent {
  title: string;
  plain: string;
  people: string;
  pain: string;
  result: string;
  checks: string;
  limits: string;
  questions: string;
  slices: Slice[];
}
export interface Requirement {
  id: string;
  updated: number;
  version: number;
  confirmed?: number;
  content: SpecContent;
  sources: SourceLine[];
  versions: { at: number; version: number; content: SpecContent }[];
  turns: Turn[];
  answers: Partial<Record<AnswerKey, string>>;
  generatedBy: 'local' | 'dsh' | 'human';
  session?: string;
  pending?: { action: 'talk' | 'draft'; at: number };
  error?: string;
}
export interface Library {
  threads: ThreadHeading[];
  requirements: Array<{
    id: string;
    title: string;
    version: number;
    updated: number;
    confirmed?: number;
    count: number;
    linked: number;
    pending?: boolean;
  }>;
  groups: string[];
  canSync: boolean;
  canChat: boolean;
}
export function plainWords(text: string) {
  const terms: [RegExp, string][] = [
    [/\bHTTP\s*5\d\d\b/gi, '服务处理失败'],
    [/\bHTTP\s*404\b/gi, '没有找到请求的内容'],
    [/\bHTTP\s*422\b/gi, '提交的内容没有通过检查'],
    [/\bAPI\b/gi, '系统之间传递信息的接口'],
    [/\bUI\b/gi, '页面'],
    [/\bUX\b/gi, '使用体验'],
    [/\bSSE\b/g, '实时消息推送'],
    [/\bE2E\b/gi, '完整操作流程测试'],
    [/\bCRUD\b/gi, '新增、查询、修改和删除'],
    [/\bPRD\b/gi, '需求说明'],
    [/\bSDK\b/gi, '接入工具包'],
    [/幂等(?:性)?/g, '重复操作也只生效一次'],
    [/持久化/g, '保存下来，重新打开后仍在'],
    [/兜底/g, '失败时的替代处理'],
    [/鉴权/g, '确认用户是否有权操作'],
    [/懒加载/g, '用到时再加载'],
    [/降级/g, '暂时提供简化功能'],
    [/回滚/g, '恢复到修改前的状态'],
    [/并发/g, '同时进行'],
    [/重试/g, '再试一次'],
    [/异步处理/g, '在后台处理，不阻塞当前操作'],
    [/链路/g, '操作过程'],
  ];
  return terms.reduce((s, [re, to]) => s.replace(re, to), text).replace(/`([^`]+)`/g, '$1');
}
export function exportSpec(r: Requirement, plain = false) {
  const c = r.content;
  const parts = [
    '# ' + c.title,
    r.id + ' · v' + r.version + (r.confirmed === r.version ? ' · 已确认' : ' · 讨论稿'),
    '## 一句话说明',
    c.plain,
    '## 谁会用',
    c.people,
    '## 现在的问题',
    c.pain,
    '## 希望发生什么',
    c.result,
    '## 怎样判断做好了',
    c.checks,
    '## 本次范围与限制',
    c.limits,
    '## 仍需确认',
    c.questions || '暂无已记录的待确认项。',
    '## 可以单独交付的任务',
    ...c.slices.flatMap((s, i) => [
      '### ' + (i + 1) + '. ' + s.title + (s.taskId ? ' · ' + s.taskId : ''),
      ...(plainWords(s.title) === plainWords(s.goal) ? [] : [s.goal]),
      '通过条件\n' + s.acceptance,
    ]),
  ];
  if (!plain && r.sources.length)
    parts.push(
      '## 讨论来源',
      ...r.sources.map(
        (s) =>
          '- ' +
          s.title +
          ' · ' +
          (s.thread ? s.thread + ' / ' : '') +
          s.id.slice(0, 12) +
          '\n> ' +
          s.body.replace(/\n/g, '\n> ').slice(0, 900),
      ),
    );
  return parts.map((v) => (plain ? plainWords(v) : v)).join('\n\n');
}
