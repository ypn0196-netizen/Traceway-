import type { ChangeTurn, ToolId, ProfileChoice } from './engineering';
import type { FlowSelection, FlowSpec } from './flow';

export type CanvasPage = 'progress' | 'evidence' | 'draft';
export type ActivityState = 'busy' | 'ready' | 'waiting' | 'attention' | 'done' | 'stopped';
export interface Actor {
  key?: string;
  access?: string;
  name: string;
  state: ActivityState;
  label: string;
  duty: string;
  detail?: string;
  model?: string;
  started?: number;
  elapsed?: number;
  files?: string[];
  question?: string;
}
export interface Activity {
  flow?: FlowSpec;
  hasDelivery?: boolean;
  id: string;
  kind: 'team' | 'experts' | 'compare' | 'host' | 'check';
  title: string;
  state: ActivityState;
  label: string;
  location: string;
  updated: number;
  actors: Actor[];
  outcome?: string;
  canStop?: boolean;
}
export interface FlowDelivery {
  id: string;
  title: string;
  partial: boolean;
  parts: { role: string; text: string }[];
  note: string;
}
export interface ChatEvidence {
  id: string;
  tool: ToolId;
  title: string;
  state: ActivityState;
  label: string;
  at: number;
  turnSeq?: number;
  target?: string;
  details: string[];
}
export interface CanvasDraft {
  title: string;
  text: string;
  revision: number;
  canUndo: boolean;
}
export interface ChatPlan {
  /** Only the editable graph survives restart. Authorizations are process-local. */
  needsPreview?: boolean;
  flow: FlowSpec;
  selections: FlowSelection[];
  id: string;
  goal: string;
  acceptance: string;
  mode: string;
  updated: number;
  waves: { name: string; task: string; model: string; write: boolean }[][];
  executable: boolean;
}
export interface ConversationView {
  session: string;
  project?: string;
  workspace: string;
  activities: Activity[];
  changes?: Pick<ChangeTurn, 'seq' | 'turn' | 'files' | 'at' | 'total' | 'partial'>;
  evidence: ChatEvidence[];
  draft?: CanvasDraft;
  plan?: ChatPlan;
  models?: ProfileChoice[];
  focus?: { event: string; page: CanvasPage | 'hide'; at: number };
  at: number;
}

export function lineFor(v: ConversationView): string {
  const active = v.activities.filter((a) => a.state === 'busy' || a.actors.some((j) => j.state === 'busy'));
  const newest = [...v.activities].filter((a) => a.kind !== 'host').sort((a, b) => b.updated - a.updated)[0];
  const jobs = active.length ? active.flatMap((a) => a.actors) : v.plan ? [] : newest?.actors || [];
  const blocked = jobs.find((j) => j.state === 'attention');
  const busy = jobs.filter((j) => j.state === 'busy');
  const waiting = jobs.filter((j) => j.state === 'waiting').length;
  if (blocked) return blocked.name + ' · ' + (blocked.question || blocked.detail || blocked.label).slice(0, 66);
  if (busy.length) {
    const more = busy.length > 2 ? '等 ' + busy.length + ' 位' : '';
    const who =
      busy
        .slice(0, 2)
        .map((j) => j.name)
        .join('、') + more;
    return (
      who +
      ' · ' +
      (busy.length === 1 ? busy[0]!.duty : '并行处理中') +
      (waiting ? ' · ' + waiting + ' 项等待' : '')
    );
  }
  if (v.plan)
    return v.plan.needsPreview
      ? '上次编排已保存 · 请重新预览后启动'
      : v.plan.executable
        ? '分工已拟好 · 等你确认后再启动'
        : '本会话的编排已保存 · 当前宿主仅支持预览';
  if (newest?.state === 'attention') return newest.label + ' · ' + newest.title;
  const check = v.evidence
    .filter((e) => !v.changes || e.turnSeq === v.changes.seq)
    .find(
      (e, i, all) =>
        all.findIndex((row) => row.tool === e.tool) === i && (e.state === 'attention' || e.state === 'busy'),
    );
  if (check) return check.title + ' · ' + check.label;
  if (v.changes && !v.evidence.some((e) => e.tool === 'verify' && e.turnSeq === v.changes?.seq))
    return '第 ' + v.changes.turn + ' 轮改动 ' + v.changes.total + ' 个文件 · 未找到对应的脚本实测记录';
  return '';
}

// Draft text stays inside DSH. No network calls, persistence or submission.
export function composerSuggestion(draft: string): string {
  const s = draft.trim().slice(0, 350);
  if (!s || s.length > 140 || /(?:\x60\x60\x60|https?:\/\/|#(?:AI|TW|REQ)-|#项目进展|#本轮检查)/i.test(s))
    return '';
  if (
    /^(?:请|帮我|麻烦|我想|你能|给我)*\s*(?:优化|完善|改进|改好|提升)(?:下|一下)?(?:这[个份]|一下)?[^，。！？\n]{0,16}[。！？]?$/.test(
      s,
    ) &&
    !/性能|速度|缩短|减少|提高|改成|只改|保持|不改|验收|不要|只查|别改|耗时|可读性|无障碍|体验/.test(s)
  )
    return '你最想改善哪一点？例如缩短加载时间，或少填几个字段。';
  if (
    /^(?:请|帮我|麻烦|我想|给我)*\s*(?:写|写一份|起草|生成)(?:个|份|一篇|一份)?(?:文档|报告|教程|说明|指南|介绍|上手指南)[。！]?$/.test(
      s,
    )
  )
    return '这份内容要给谁看？说出读者和用途，文稿更容易一次写对。';
  if (/^(?:帮我|请|麻烦)?(?:修|解决|排查)(?:一下|下)?(?:这个|那个)?(?:报错|问题|错误|bug)[。！]?$/i.test(s))
    return '补一句触发步骤和期望结果，或直接引用当前项目的问题编号。';
  return '';
}

export function requestedPage(message: string): CanvasPage | 'hide' | undefined {
  const s = message.replace(/[\s，。！？,.!？?]/g, '');
  if (s.length > 54) return;
  if (
    /^(?:请|帮我|把|先|请把)*(?:收起|关掉|关闭|隐藏)(?:右侧|右边|当前|这个|寻迹|实时|的)*画布(?:吧|一下)?$|^(?:把|请把)?(?:寻迹|实时)?画布(?:收起|关掉|关闭|隐藏)(?:来|吧)?$/.test(
      s,
    )
  )
    return 'hide';
  if (
    /^(?:请|帮我|先|只|我想)*(?:打开|看|展开|显示|切到|切换到|看看|查看|看下|看一下)(?:一下|本轮|当前|这次|寻迹|右侧|的|测试|验证|检查|画布|实测)*(?:证据|检查结果|验证记录|测试结果|改动明细)$/.test(
      s,
    )
  )
    return 'evidence';
  if (
    /^(?:请|帮我|先|我想)*(?:打开|显示|展开|查看|看看|切到|切换到|回到)(?:一下|当前|本次|寻迹|实时|右侧|右边|的|协作|工作|进度|流程|节点)*(?:画布|分工|流程|流程图|进度面板)(?:吧)?$/.test(
      s,
    )
  )
    return 'progress';
  if (
    /^(?:请|帮我|先|我想)*(?:打开|看|展开|显示|查看|回到|切到|切换到)(?:当前|文稿|寻迹|的|画布)*(?:文稿|草稿|画布文稿)$/.test(
      s,
    )
  )
    return 'draft';
}

export type ChatIntent =
  | 'progress'
  | 'evidence'
  | 'handoff'
  | 'draft'
  | 'plan'
  | 'hide'
  | 'flow'
  | 'project'
  | 'delivery';
export function chatIntent(message: string): ChatIntent | undefined {
  const s = message.trim();
  if (!s || s.length > 360 || /[\x60]{3}|^>|^翻译|^复述|^解释这句话/.test(s)) return;
  const page = requestedPage(s);
  if (page) return page;
  if (
    /(?:专家|流程|分工|小组|刚才|这次|本次|最终|交付|上次).{0,15}(?:最终稿|定稿|最终结果|最终结论|交付物|交付内容|交付结果|交了什么|交付了什么|产出|成果)|(?:给我|查看|展示|看看|打开|发我|读一下).{0,10}(?:最终稿|定稿|专家结果|流程结果)/.test(
      s,
    ) &&
    !/整理成|修改成|写进|放到|放进/.test(s)
  )
    return 'delivery';
  if (
    /谁.{0,5}在等我|谁.{0,5}等我决定|谁还没交付|谁被卡住|哪些节点.{0,6}(?:工作|执行|阻塞|等待|卡住)|(?:哪个|哪些|什么)(?:节点|角色).{0,8}(?:模型|负责|分配)|(?:谁|什么角色).{0,8}用的什么模型/.test(
      s,
    )
  )
    return 'progress';
  if (
    /(?:改名|调整依赖|改成串行|改为串行|改成并行|改为并行|先后顺序|改线|断开连线|两步.{0,5}(?:串行|并行)|节点.{0,8}依赖|等.{0,10}(?:完成|交付)后再|指定.{0,12}模型|模型.{0,8}(?:节点|角色|分工))/.test(
      s,
    )
  )
    return 'flow';
  if (
    /(?:调整|修改|改一下|重排|编排|更新|增加|新增|删除|移除|插入|去掉|加一|切换|换成|查看).{0,25}(?:节点|依赖|连线|流程|分工|前置|模型)|(?:主笔|编辑|审查|架构|核对|测试|开发|分工|节点|专家).{0,24}(?:改成|改为|放到|并行|顺序|串行|之后|之前|上游|下游|前面|后面|改用|换成)|(?:让|把|将).{0,40}(?:先于|之后再|作为.+前置|放在.{1,15}[前后])/.test(
      s,
    )
  )
    return 'flow';
  if (
    !s.includes('#项目进展') &&
    /(?:整个|当前|这个|本)?项目(?:现在|目前|最近|整体)?(?:进展|进度|到哪|在忙什么|还有哪些任务)/.test(s)
  )
    return 'project';
  if (
    /(?:谁|哪些人|哪个角色|几个(?:人|角色|专家|智能体)|哪些(?:角色|专家|智能体|任务|分工)|哪个(?:智能体|专家)).{0,10}(?:工作|在忙|在做|在跑|在改|干活|还没|卡住|等待|执行|负责|进行|运行|完成|处理)|(?:进度|任务|分工|协作|专家|工作|现在|目前).{0,10}(?:怎么样|到哪|进展|卡在哪|卡住|等谁|等什么|在做什么|在干嘛|进行到|需要我|在忙什么)|^(?:现在|目前)?(?:谁在忙|进度呢|进度如何|卡在哪|还有谁|在等什么|在等谁|还差什么|还有哪些没做|需要我做什么|谁还没做完)/i.test(
      s,
    )
  )
    return 'progress';
  if (
    /写.{0,6}交接|(?:整理|生成|做|总结|准备|留).{0,12}(?:交接|接手)|给.{0,10}接手.{0,10}(?:三句|概括|说明|总结)|交接(?:稿|单|一下|给|总结)/.test(
      s,
    )
  )
    return 'handoff';
  if (
    /测过(?:了)?吗|(?:这轮|本轮|刚才|刚刚|这次|还有|哪些|什么|有没有|是否|真的|刚做的).{0,16}(?:测试|实测|跑过|验收|检查结果|改了|验证|没测|没验)|(?:测试|检查|实测).{0,8}(?:通过了吗|证据|跑了没|结果如何|失败了吗)|只看证据/.test(
      s,
    )
  )
    return 'evidence';
  if (
    /(?:预览|准备|拟个|规划|先看|给我看|安排|帮我分|找|让|组建|启动).{0,20}(?:分工|专家|小组|多[个名位]?智能体|多\s*agent)|(?:小组|专家|多人|分头|并行).{0,18}(?:协作|分工|核对|实现|审查|写|修复|设计|派发)/i.test(
      s,
    )
  )
    return 'plan';
  if (
    /画布|(?:恢复|回到|撤销|退回)(?:到)?上一版|(?:这份|这篇|刚才的)(?:草稿|文稿|指南)|交接稿|(?:精简|缩|改)成(?:两步|三句|一句话)/.test(
      s,
    )
  )
    return 'draft';
}
