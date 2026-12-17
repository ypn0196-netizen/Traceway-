import { useRef, type ReactNode } from 'react';
import { ExpertForm } from './expert-form';
import { FileUp, Info } from 'lucide-react';
import {
  checkLabels,
  type Fields,
  type ToolId,
  type EngineeringState,
  type ProfileChoice,
  type ProjectTarget,
} from '../shared/engineering';
import type { Feedback } from './common';

type Props = {
  tool: ToolId;
  state: EngineeringState;
  fields: Fields;
  set: (patch: Fields) => void;
  target?: ProjectTarget;
  models: ProfileChoice[];
  toast: Feedback;
  session: string;
  seq: number;
  files: string[];
};
type Opt = [string, string];
export function EngineeringFields({
  tool,
  state,
  fields: f,
  set,
  target,
  models,
  toast,
  session,
  seq,
  files,
}: Props) {
  const fileInput = useRef<HTMLInputElement>(null);
  const value = (k: string) => String(f[k] ?? '');
  const field = (k: string, label: string, placeholder = '', rows = 1, more: ReactNode = null) => (
    <label key={k} className="en-field">
      <span>{label}</span>
      {rows > 1 ? (
        <textarea
          aria-label={label}
          rows={rows}
          value={value(k)}
          placeholder={placeholder}
          onChange={(e) => set({ [k]: e.target.value })}
        />
      ) : (
        <input
          type="text"
          aria-label={label}
          placeholder={placeholder}
          value={value(k)}
          onChange={(e) => set({ [k]: e.target.value })}
        />
      )}
      {more && <small>{more}</small>}
    </label>
  );
  const select = (k: string, label: string, options: Opt[], onChange?: (x: string) => Fields) => (
    <label key={k} className="en-field">
      <span>{label}</span>
      <select
        aria-label={label}
        value={value(k)}
        onChange={(e) => set({ [k]: e.target.value, ...onChange?.(e.target.value) })}
      >
        {options.map(([id, title]) => (
          <option key={id} value={id}>
            {title}
          </option>
        ))}
      </select>
    </label>
  );
  const numeric = (k: string, label: string, min = 1, max = 600) => (
    <label className="en-field" key={k}>
      <span>{label}</span>
      <input
        type="number"
        min={min}
        max={max}
        value={value(k)}
        onChange={(e) => set({ [k]: e.target.value })}
      />
      <small>
        {min} – {max.toLocaleString()}
      </small>
    </label>
  );
  const toggle = (k: string, title: string, note?: string, disabled = false) => (
    <label key={k} className="en-toggle">
      <input
        type="checkbox"
        checked={f[k] === true}
        disabled={disabled}
        onChange={(e) => set({ [k]: e.target.checked })}
      />
      <span>
        {title}
        {note && <small>{note}</small>}
      </span>
    </label>
  );
  const info = (content: ReactNode, warning = false) => (
    <div className={'en-info' + (warning ? ' warn' : '')}>
      <Info size={15} />
      <span>{content}</span>
    </div>
  );
  const modelsList: Opt[] = [
    ['', '使用项目分流或默认模型'],
    ['default', '始终使用宿主默认'],
    ...models.map((m) => [m.id, m.label] as Opt),
  ];
  const sourceOpt: Opt[] = [
    ['paste', '粘贴或选择文件'],
    ['local', '项目内的文件'],
  ];
  const importFile = (
    key: string,
    label: string,
    placeholder: string,
    accept = '.txt,.md,.json,.log,.csv,.yaml,.yml,.sql,.prisma,.jsonl',
  ) => (
    <div className="en-import">
      {field(key, label, placeholder, 6)}
      <input
        ref={fileInput}
        type="file"
        hidden
        accept={accept}
        onChange={async (e) => {
          const input = e.currentTarget,
            file = input.files?.[0];
          input.value = '';
          if (!file) return;
          if (file.size > 74000) {
            toast('文件超过 74 KB，请改用项目相对路径或摘取相关片段。', 'error');
            return;
          }
          try {
            const data = await file.text();
            set({ [key]: data });
          } catch {
            toast('未能读取文件。', 'error');
          }
        }}
      />
      <button className="en-flat" type="button" onClick={() => fileInput.current?.click()}>
        <FileUp size={14} />
        选取文件
      </button>
    </div>
  );
  const checks = (target?.checks || []).map((c) => [c.id, (checkLabels[c.id] || c.id) + ' · ' + c.id] as Opt);
  const check = target?.checks.find((c) => c.id === f.script);
  const pickScript = (
    <>
      {select(
        'script',
        '运行脚本',
        tool === 'compare'
          ? [['', '仅对比实现，不运行脚本'], ...checks]
          : checks.length
            ? checks
            : [['', '当前包没有可用检查']],
      )}
      {check && (
        <div className="en-command">
          <b>
            {target!.manager} run {check.id}
          </b>
          <code>{check.command}</code>
          <small>包含项目声明的前后置脚本。请确认这是你信任的项目。</small>
        </div>
      )}
    </>
  );
  const changed = state.changes.find((x) => (!session || x.session === session) && (!seq || x.seq === seq));
  const scope: Opt[] = [
    ...(changed ? [['turn', '本轮改动 · ' + changed.total + ' 个文件'] as Opt] : []),
    ['working', 'Git 工作区 · 未暂存与未跟踪'],
    ['staged', 'Git 暂存区'],
  ];
  const targetPicker =
    state.targets.length &&
    [
      'teamwork',
      'doctor',
      'verify',
      'compare',
      'packages',
      'review',
      'journey',
      'settings',
      'summary',
      'archive',
      'mock',
      'mask',
      'contract',
      'logs',
      'load',
      'prd',
    ].includes(tool)
      ? select(
          'target',
          '运行目录',
          state.targets.map((v) => [v.path, v.name + '  ·  ' + v.path]),
          (v) => ({
            script: ['compare', 'teamwork'].includes(tool)
              ? ''
              : state.targets.find((t) => t.path === v)?.checks[0]?.id || '',
            trust: false,
          }),
        )
      : null;
  const form = () => {
    switch (tool) {
      case 'teamwork':
        return <ExpertForm fields={f} set={set} models={models} targets={state.targets} />;
      case 'doctor':
        return (
          <>
            {info(
              '检查项目清单、锁文件、Node 版本、依赖目录和 Git 基线。不会安装依赖，也不会把环境变量值写入报告。',
            )}
            {target && (
              <div className="en-pills">
                <span>{target.manager}</span>
                <span>Node {target.node || '未限制'}</span>
                <span>{target.checks.length} 个检查</span>
              </div>
            )}
          </>
        );
      case 'prompt':
        return (
          <>
            {select('mode', '处理方式', [
              ['implement', '实施并验证'],
              ['plan', '制定方案'],
              ['review', '只读审查'],
            ])}
            {field('goal', '希望完成什么', '写清可观察的结果', 3)}
            {field('constraints', '限制与范围', '例如保留旧接口，避免改动登录流程', 2)}
            {field('acceptance', '怎样算完成', '成功和失败时应分别发生什么', 2)}
            {field('files', '相关文件', '可选，每行一个项目相对路径', 2)}
            {files.length > 0 && (
              <div className="en-pills">
                {files.slice(0, 8).map((name) => (
                  <button
                    type="button"
                    key={name}
                    onClick={() =>
                      set({
                        files: [...new Set([...value('files').split('\n').filter(Boolean), name])].join('\n'),
                      })
                    }
                  >
                    + {name}
                  </button>
                ))}
              </div>
            )}
          </>
        );
      case 'handoff':
        return (
          <>
            {field('goal', '下一步接着做什么', '可选，例如继续定位上一次失败', 3)}
            {toggle('history', '附带本会话最近 6 条公开消息', '只提取公开文字，交接单保存在本机。', !session)}
            {info('包括已确认需求、待处理任务、项目决定与最近验证。生成后可以编辑并填回草稿。')}
          </>
        );
      case 'verify':
        return (
          <>
            {pickScript}
            {numeric('timeout', '超时秒数', 15, 600)}
            {!checks.length &&
              info(
                '没有发现支持的 package.json 检查脚本。切换到含 test、typecheck 或 lint 的项目后再运行。',
                true,
              )}
          </>
        );
      case 'review':
        return (
          <>
            {select('scope', '差异来源', scope)}
            {toggle(
              'ai',
              '请独立的 DSH 会话复核',
              '仅允许读取与检索工具。会将脱敏后的差异送给所选模型，按你的账号计费。',
              !state.host || !state.canGuard,
            )}
            {f.ai === true && select('model', '审查模型', modelsList)}
            {info(
              '本地规则会提示敏感值、同步阻塞、类型放宽和边界问题。工作区检查未暂存和未跟踪的文件。只审查已经选入提交的内容时，请选 Git 暂存区。',
            )}
          </>
        );
      case 'prd':
        return (
          <>
            {select(
              'source',
              '需求来源',
              [...sourceOpt, ['feishu', '飞书云文档'], ['notion', 'Notion 页面']],
              () => ({ value: '' }),
            )}
            {field('title', '需求名称', '留空时提取首行标题')}
            {f.source === 'paste'
              ? importFile('value', '需求正文', '支持 Markdown 列表和“目标 → 验收条件”')
              : field(
                  'value',
                  f.source === 'local' ? '项目相对路径' : '页面链接或 ID',
                  f.source === 'local' ? 'docs/需求.md' : '填写有读取授权的页面链接',
                )}
            {['feishu', 'notion'].includes(value('source')) &&
              info(
                '用本机 TRACEWAY_' +
                  (f.source === 'notion' ? 'NOTION' : 'FEISHU') +
                  '_TOKEN 仅读取本次文档，不回写外部页面。',
              )}
            {toggle(
              'save',
              '保存到需求工坊',
              '形成可编辑的讨论稿。确认后可批量建任务，验收进度自动反映在看板。',
            )}
          </>
        );
      case 'compare':
        return (
          <>
            {field('goal', '共同目标', '用两种方式实现同一个目标', 3)}
            {field('ideas', '方案方向', '每行一个，共 2 或 3 个', 3)}
            {field('acceptance', '共同验收标准', '所有方案使用相同的验收口径', 2)}
            {select('isolate', '隔离方式', [
              ['copy', '独立文本副本 · 含未提交源码'],
              ['git', 'Git 工作树 · 从干净的 HEAD 创建分支'],
            ])}
            {value('ideas')
              .split('\n')
              .filter(Boolean)
              .slice(0, 3)
              .map((s, i) =>
                select('model' + i, String.fromCharCode(65 + i) + ' · ' + s.slice(0, 18), modelsList),
              )}
            {pickScript}
            {!!f.script && numeric('rounds', '每个方案重复次数', 1, 5)}
            {info(
              '创建独立 DSH 会话，可能消耗模型额度。副本不含现有 node_modules 或常见密钥文件。使用无外部依赖的基准最可靠。所选命令将运行生成的代码，不自动合并。',
              true,
            )}
          </>
        );
      case 'journey':
        return (
          <>
            {field('url', '本机页面地址', 'http://127.0.0.1:3000/')}
            {field(
              'steps',
              '走查步骤',
              '出现 订单列表\n点击 查看详情\n出现 订单编号\n截图 订单详情',
              5,
              '每行一步。支持点击、出现、输入 标签 = 测试值、等待 毫秒和截图。',
            )}
            {toggle('mobile', '同时检查 390 px 窄屏')}
            {toggle('forms', '允许同源测试写请求', '可能改变本地测试数据，禁止用于真实业务。')}
            {target?.devServer &&
              toggle(
                'launch',
                '自动启动并在完成后停止服务',
                target.manager + ' run ' + target.devServer + '，目标端口须空闲。',
              )}
            {info('使用独立的无头浏览器，阻止第三方请求。截图保存在本机，注意页面中可能出现的隐私信息。')}
          </>
        );
      case 'logs':
        return (
          <>
            {select('source', '日志来源', [...sourceOpt, ['remote', '已配置的只读日志接口']], () => ({
              value: '',
            }))}
            {f.source === 'remote' ? (
              <>
                {field('query', '请求编号', '可选，最多读取 100 条')}
                {info('仅使用在本机预设的 TRACEWAY_LOG_URL，凭据由 TRACEWAY_LOG_TOKEN 提供。')}
              </>
            ) : f.source === 'local' ? (
              field('value', '项目相对路径', 'logs/test.log')
            ) : (
              importFile('value', '错误信息', '粘贴编译错误、异常堆栈或失败请求')
            )}
            {toggle('import', '同时保存到当前项目问题收件箱', '会创建或更新对应问题的出现记录。')}
          </>
        );
      case 'load':
        return (
          <>
            {field('url', '本机 GET 地址', 'http://127.0.0.1:3000/health')}
            <div className="en-row">
              {numeric('count', '请求次数', 1, 200)}
              {numeric('concurrency', '并发数', 1, 8)}
              {numeric('budget', 'P95 目标 · ms', 1, 60000)}
            </div>
            {field('profile', 'CPU 采样文件', '可选，项目内的 .cpuprofile')}
            {field('slow', '慢查询摘要', '可选，请先删除业务数据', 2)}
            {toggle('preview', '保留首个响应的脱敏片段')}
            {info('仅对你有权限的本机测试接口使用。最多 200 次请求，无凭据，不跟随重定向。', true)}
          </>
        );
      case 'packages':
        return (
          <>
            {toggle(
              'online',
              '向 OSV 查询已公开漏洞',
              '将分批发送固定版本的 npm 包名和版本号，默认排除作用域包。',
            )}
            {f.online === true &&
              toggle('scoped', '也查询 @scope 下的依赖', '可能包括私有包名，确认可以对外提供后再选。')}
            {info('默认只做本地依赖与许可证清点。未知许可和需复核条款单独显示，不自动修改锁文件。')}
          </>
        );
      case 'mock':
        return (
          <>
            {select('format', '输出格式', [
              ['csv', '每张表一份 CSV'],
              ['sqlite', '独立 SQLite 样例库'],
            ])}
            <div className="en-row">
              {numeric('count', '主要表行数', 1, 1000000)}
              {field('seed', '随机种子', '相同种子可复现')}
            </div>
            {field('path', '结构文件', '可选，项目内 .sql 或 schema.prisma')}
            {!f.path && importFile('schema', '建表语句或 Prisma 模型', '留空使用客户和订单示例')}
            {field(
              'rules',
              '字段规则',
              '{"orders.amount_cents":{"min":100,"max":50000}}',
              3,
              '支持“表.字段”对应的枚举数组或整数范围。优先识别单列主外键，复杂约束请查看报告提示。',
            )}
          </>
        );
      case 'mask':
        return (
          <>
            {select('source', '数据来源', [...sourceOpt, ['postgres', '指定的 PostgreSQL 只读视图']], () => ({
              value: '',
            }))}
            {f.source === 'postgres' ? (
              <>
                {numeric('count', '取样行数', 1, 1000)}
                {info('仅使用本机设置的只读视图和许可列。请优先使用上游已去标识的视图。')}
              </>
            ) : f.source === 'local' ? (
              field('value', '相对路径', 'fixtures/sample.csv')
            ) : (
              importFile('value', '样例记录', '带表头的 CSV 或 JSON 数组')
            )}
            {field('extra', '额外替换的列名', '例如 region,employeeNo')}
            {info('未知自由文本会替换为本批次内的假名，输出保存在本机。请在使用前抽样复核。', true)}
          </>
        );
      case 'diagram':
        return (
          <>
            {field('focus', '关注的入口', '可选，搜索文件名、路由或符号')}
            {select('format', '预览格式', [
              ['flow', 'Mermaid 架构图'],
              ['sequence', 'Mermaid 时序草图'],
              ['plant', 'PlantUML 时序草图'],
            ])}
            {info('优先聚焦本轮改动，输出可用于 README 与 Wiki 的图表片段，保留现有文档。')}
          </>
        );
      case 'contract':
        return (
          <>
            {field('path', '项目内契约路径', 'openapi.yaml，或直接在下方粘贴')}
            {!f.path && importFile('value', 'OpenAPI 内容', 'JSON 或 YAML，支持常见本地 schema 引用')}
            {info('生成独立的类型和请求文件，使用前请核对鉴权和公开字段。')}
          </>
        );
      case 'scaffold':
        return (
          <>
            {field('name', '模块名', 'Order')}
            {field('columns', '字段定义', 'title:string,price:number,paid:boolean', 2)}
            {field(
              'template',
              '自定义模板',
              '可选，支持 {{Name}}、{{name}} 和 {{model}}。留空生成 CRUD 模块。',
              4,
            )}
          </>
        );
      case 'summary':
        return (
          <>
            {field('title', '报告标题', '默认使用项目名称')}
            {numeric('days', '最近天数', 1, 180)}
            {toggle('release', '输出版本发布说明', '仅列出可核对的提交和交付。')}
            {field('value', '补充记录', '可选，粘贴已关闭的 Issue / PR JSON 列表或人工整理的要点', 3)}
          </>
        );
      case 'community':
        return (
          <>
            {select('platform', '来源', [
              ['paste', '导入 Issue / PR 列表'],
              ['github', 'GitHub'],
              ['gitee', 'Gitee'],
            ])}
            {f.platform === 'paste' ? (
              importFile('value', '导出 JSON', '包含 number、title、body 的数组')
            ) : (
              <>
                {field('repo', '仓库', 'owner/repo')}
                {toggle('closed', '读取已关闭事项')}
                {info('将读取指定仓库近期事项，仅草拟回复，未自动执行外部代码。')}
              </>
            )}
          </>
        );
      case 'archive':
        return (
          <>
            {select('location', '扫描位置', [
              ['project', '项目目录'],
              ['downloads', '本机 Downloads'],
            ])}
            {f.location !== 'downloads' && field('path', '项目相对目录', 'docs')}
            {toggle('content', '检查文本内容和 PDF 首页', '仅在本机读取，扫描版图片暂不识别。')}
            {info('预览最多 100 个文件，不递归。需要保留分类副本时，核对清单后再点复制。')}
          </>
        );
      case 'memory':
        return (
          <>
            {field('title', '决定主题', '如订单金额单位')}
            {field('body', '决定、理由与适用范围', '写清何时需要重新评估', 4)}
            {field('source', '依据', '可选，需求编号或提交号')}
            {info('同名主题的新决定会取代旧条目。交接时只引用有效决定。')}
          </>
        );
      case 'habits':
        return (
          <>
            {field('text', '这次为什么退回', '例如缺少边界测试，或者改动了无关代码', 3)}
            {info('来自主动反馈和寻迹任务的返工记录，不扫描其他会话。点击下方候选后才会写入项目规则。')}
          </>
        );
      case 'settings':
        return (
          <>
            {toggle(
              'guard',
              '保护敏感文件与明显危险命令',
              '对当前项目 DSH 工具请求追加检查，仅覆盖能识别的调用。',
              !state.canGuard,
            )}
            {toggle(
              'gate',
              '提交前要求暂存区审查通过',
              '仅适用于能识别的 DSH Git 提交操作，不安装全局 Git 钩子。',
              !state.canGuard,
            )}
            {f.gate === true && (
              <>
                {toggle(
                  'aiGate',
                  '提交前自动发起独立只读审查',
                  '缺少当前版本的结论时暂停提交。调用模型会发送脱敏差异并消耗账号额度，审查后需重新提交。',
                  !state.host || !state.canGuard,
                )}
                {toggle(
                  'blockHigh',
                  '高风险依赖阻止提交',
                  '仅在暂存区涉及依赖清单时生效。要求同目录、同暂存内容、24 小时内的完整联网核对，不支持的锁文件和未查全的依赖会暂停提交。',
                )}
              </>
            )}
            {toggle('autoReview', '每轮改动后执行本地规则审查', '不会自动调用模型。')}
            {toggle('autoAudit', '依赖清单变化后自动清点许可')}
            {f.autoAudit &&
              toggle('allowExternalAudit', '自动清点时允许查询 OSV', '只发送非作用域的 npm 包名和版本。')}
            {toggle(
              'autoCheck',
              '变更后运行所选检查',
              '只对当前包生效。清单或锁文件变化后须重新授权。',
              !checks.length,
            )}
            {f.autoCheck === true && (
              <>
                {pickScript}
                {toggle(
                  'trust',
                  '信任当前目录及脚本中的代码，允许在本机执行',
                  '项目代码和测试脚本可读写文件、访问网络。请仅在可信仓库启用。',
                )}
              </>
            )}
            {toggle(
              'routing',
              '自动选择新任务的模型',
              '仅为寻迹派发的新任务选择模型，保留全局设置和现有对话。',
              !state.canRoute,
            )}
            {f.routing === true && (
              <>
                {select('light', '轻量工作', [['', '请选择'], ...modelsList.slice(2)])}
                {select('strong', '复杂开发与审查', [['', '请选择'], ...modelsList.slice(2)])}
              </>
            )}
            {info('下列服务只显示配置状态，不读取或显示令牌值。')}
            <div className="en-pills">
              {Object.entries(state.integrations).map(([k, ready]) => (
                <span key={k}>
                  {k} · {ready ? '已配置' : '未配置'}
                </span>
              ))}
            </div>
          </>
        );
      default:
        return null;
    }
  };
  return (
    <>
      {targetPicker || null}
      {form()}
    </>
  );
}
