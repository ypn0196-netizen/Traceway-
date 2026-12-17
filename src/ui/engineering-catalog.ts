import {
  Activity,
  Archive,
  ArrowLeftRight,
  BookMarked,
  Boxes,
  ChartNoAxesCombined,
  ClipboardCheck,
  ClipboardList,
  UsersRound,
  Code2,
  Database,
  FileCode2,
  FileText,
  Fingerprint,
  FlaskConical,
  GitBranch,
  GitPullRequest,
  Globe,
  HeartPulse,
  History,
  Lightbulb,
  ListChecks,
  MessagesSquare,
  NotebookTabs,
  ScanSearch,
  Settings2,
  ShieldCheck,
  Sparkles,
  WandSparkles,
  Workflow,
  type LucideIcon,
} from 'lucide-react';
import type { Fields, ToolId } from '../shared/engineering';
export type Page = ToolId | 'all' | 'history';
export interface Meta {
  icon: LucideIcon;
  note: string;
  cta: string;
  initial: Fields;
  sample?: Fields;
}
export const groups: { title: string; icon: LucideIcon; tools: ToolId[] }[] = [
  {
    title: '对话与协作',
    icon: MessagesSquare,
    tools: ['teamwork', 'prompt', 'handoff', 'prd', 'compare', 'activity', 'memory', 'habits'],
  },
  {
    title: '检查与验证',
    icon: ShieldCheck,
    tools: ['verify', 'review', 'doctor', 'journey', 'logs', 'load', 'packages'],
  },
  { title: '工程与数据', icon: Boxes, tools: ['diagram', 'contract', 'scaffold', 'mock', 'mask'] },
  { title: '交付与整理', icon: NotebookTabs, tools: ['summary', 'community', 'archive', 'settings'] },
];
const item = (icon: LucideIcon, note: string, cta: string, initial: Fields = {}, sample?: Fields): Meta => ({
  icon,
  note,
  cta,
  initial,
  sample,
});
export const catalog: Record<ToolId, Meta> = {
  teamwork: item(
    UsersRound,
    '根据目标选择写作、开发或评审角色。先核对分工，再启动独立会话与汇总。',
    '预览分工',
    { mode: 'auto' },
  ),
  prompt: item(
    WandSparkles,
    '把目标、范围、相关文件与验收组合成可直接使用的提问。',
    '生成草稿',
    { mode: 'implement' },
    {
      goal: '修复支付失败后地址被清空的问题',
      constraints: '只调整结算页，保留现有接口。',
      acceptance: '失败后保留地址与商品，再次提交只有一笔订单。',
    },
  ),
  handoff: item(ArrowLeftRight, '将需求、阻塞、项目决定和最近验证整理成一份交接单。', '生成交接单', {
    history: false,
  }),
  activity: item(Activity, '查看运行中的会话、待验收任务与模型用量。', '刷新'),
  prd: item(
    ClipboardList,
    '从本地文档或在线资料生成分工和验收条件。保存后可在需求工坊确认并建立任务。',
    '拆解需求',
    { source: 'paste', save: true },
    {
      source: 'paste',
      value:
        '# 订单搜索\n## 功能\n- 按订单号精确查找 → 输入存在的订单号时仅出现对应订单\n- 筛选日期范围 → 起止日期当天都包含在结果里\n- 清除筛选 → 清空后显示全部订单\n## 限制\n保留现有权限范围。',
    },
  ),
  compare: item(
    GitBranch,
    '让 2 到 3 个独立会话并行实现，随后用同一命令顺序验证，保留副本和差异。',
    '确认并行派发',
    { isolate: 'copy', ideas: '优先小改动，复用现有逻辑\n优先可维护性，拆分独立模块', rounds: 1, script: '' },
  ),
  memory: item(
    BookMarked,
    '把已确认的技术与业务决定记在当前项目。可用 #项目决定 引用。',
    '保存决定',
    {},
    { title: '订单金额的单位', body: '接口统一传整数分，展示层才转换为元。回归需包含小数金额和退款。' },
  ),
  habits: item(
    Lightbulb,
    '从你主动记录和任务退回原因中找出重复问题，确认后才会加入项目规则。',
    '记录反馈',
    {},
    { text: '这次又使用了 any，而且少写了回归测试。' },
  ),
  doctor: item(HeartPulse, '核对运行版本、包管理器、锁文件、依赖目录和环境变量名称。', '开始体检'),
  verify: item(FlaskConical, '选择当前包的实际脚本，保留退出码、耗时、失败摘要与代码指纹。', '运行检查', {
    timeout: 150,
  }),
  review: item(ClipboardCheck, '检查敏感值、性能和边界问题。可以另请一个工具受限的独立会话复核。', '审查差异', {
    scope: 'working',
    ai: false,
  }),
  journey: item(
    Globe,
    '在独立浏览器中走查本机页面，记录截图、请求错误、脚本异常和横向溢出。',
    '运行走查',
    { url: 'http://127.0.0.1:3000/', steps: '', mobile: true, launch: false, forms: false },
    { url: 'http://127.0.0.1:3000/', steps: '出现 订单\n点击 查看详情\n出现 订单编号\n截图 订单详情' },
  ),
  logs: item(
    ScanSearch,
    '从错误栈和请求失败中找出源码线索，可直接转到问题收件箱。',
    '分析日志',
    { source: 'paste', import: false },
    {
      source: 'paste',
      value:
        'src/checkout.ts(38,12): error TS2322: Type string is not assignable to type number.\nGET /api/orders/123 HTTP/1.1 500',
    },
  ),
  load: item(
    ChartNoAxesCombined,
    '仅对已授权的本机测试服务发起有限 GET 请求，汇总延迟分布、吞吐和错误。',
    '开始采样',
    { url: 'http://127.0.0.1:3000/health', concurrency: 2, count: 12, budget: 800 },
  ),
  packages: item(ShieldCheck, '核对本机锁文件、依赖与许可声明，按需向 OSV 查询已公开公告。', '检查依赖', {
    online: false,
    scoped: false,
  }),
  diagram: item(Workflow, '从当前项目、指定入口或本轮变更生成两跳关系和时序草图。', '生成关系图', {
    format: 'flow',
  }),
  contract: item(
    FileCode2,
    '比较 OpenAPI 与项目路由，生成 TypeScript 类型和 fetch 请求模块。',
    '生成与核对',
    {},
    {
      value:
        'openapi: 3.0.3\ninfo: { title: Orders, version: "1" }\npaths:\n  /api/orders/{id}:\n    get:\n      operationId: getOrder\n      responses:\n        "200":\n          description: Found\n          content:\n            application/json:\n              schema: { $ref: "#/components/schemas/Order" }\ncomponents:\n  schemas:\n    Order:\n      type: object\n      required: [id]\n      properties:\n        id: { type: string }\n        amount: { type: integer }',
    },
  ),
  scaffold: item(Code2, '生成带类型的增删改查模块或使用自己的模板，不覆盖项目同名文件。', '生成代码', {
    name: 'Order',
    columns: 'title:string,amountCents:number,paid:boolean',
  }),
  mock: item(
    Database,
    '生成有关联的测试记录，可下载 CSV 或单独的 SQLite 样例库。',
    '生成测试数据',
    { count: 100, format: 'csv', seed: 'traceway' },
    {
      schema:
        'CREATE TABLE customers (id INTEGER PRIMARY KEY, name TEXT, email TEXT);\nCREATE TABLE orders (id INTEGER PRIMARY KEY, customer_id INTEGER REFERENCES customers(id), amount_cents INTEGER, status TEXT);',
      rules: '{"orders.status":["paid","paid","pending"],"orders.amount_cents":{"min":100,"max":50000}}',
      count: 100,
      format: 'sqlite',
      seed: 'shop-demo',
    },
  ),
  mask: item(
    Fingerprint,
    '替换结构化数据中的常见标识，保留同批次关联。请复核输出后再用于复现。',
    '生成脱敏副本',
    { source: 'paste' },
    {
      source: 'paste',
      value:
        'id,name,email,phone,region\n51,测试用户,example@example.invalid,13800000000,华东\n51,测试用户,example@example.invalid,13800000000,华东',
      extra: 'region',
    },
  ),
  summary: item(FileText, '将项目提交、已验收的任务和问题记录整理成可编辑的周报或发版草稿。', '生成报告', {
    days: 7,
    release: false,
  }),
  community: item(
    GitPullRequest,
    '读取 Issue 与 PR，分类、排序并草拟回复。不会向平台提交。',
    '整理待办',
    { platform: 'paste' },
    {
      platform: 'paste',
      value:
        '[{"number":41,"title":"切换工作区后页面崩溃","body":"新建会话再切换可复现"},{"number":42,"title":"希望支持导出 CSV"},{"number":43,"title":"改进导出逻辑","pull_request":{}}]',
    },
  ),
  archive: item(
    Archive,
    '按文件名和可选的 PDF 首页内容分类，先预览再创建副本，始终保留原文件。',
    '生成归档预览',
    { location: 'project', path: '.', content: false },
  ),
  settings: item(Settings2, '选择项目模型、检查与操作保护。仅作用于当前项目。', '保存项目设置'),
};
export const quickSelection: ToolId[] = [
  'teamwork',
  'prompt',
  'verify',
  'review',
  'handoff',
  'prd',
  'activity',
];
export const otherIcons = { History, ListChecks, Sparkles };
export const labels = {
  running: '运行中',
  failed: '运行失败',
  cancelled: '已取消',
  attention: '需核对',
  done: '已完成',
};
