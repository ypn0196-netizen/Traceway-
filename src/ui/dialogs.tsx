import { useState, type FormEvent } from 'react';
import {
  ArrowRight,
  CircleAlert,
  CircleCheck,
  Code2,
  Copy,
  Download,
  FileInput,
  FolderOpen,
  Play,
  Plus,
  Puzzle,
  RefreshCcw,
  SquareTerminal,
  Trash2,
  Zap,
} from 'lucide-react';
import { kinds, kindNames, levelNames, type Board, type Detail, type Rule } from '../shared/model';
import { pathname } from '../shared/privacy';
import { api, copy, download, FormError, Modal, serviceOrigin, useAction, type Feedback } from './common';

import { Lookup } from './lookup';
export type DialogName =
  | 'add'
  | 'connect'
  | 'capture'
  | 'rule'
  | 'rules'
  | 'lab'
  | 'brief'
  | 'shortcuts'
  | 'clear'
  | 'palette'
  | 'projects'
  | 'lookup';
export type DialogState = { name: DialogName; rule?: Rule; fixed?: boolean; useCurrent?: boolean };
export interface DialogProps {
  current: DialogState;
  board: Board;
  detail?: Detail;
  toast: Feedback;
  close: () => void;
  show: (d: DialogState) => void;
  switchProject: (id: string) => void;
  ticket: (id: string, verify?: boolean) => void;
  changed: () => void;
}
function ImportForm({ board, close, toast, ticket }: DialogProps) {
  const [paste, setPaste] = useState(true),
    { busy, error, run } = useAction();
  const [content, type] = useState(''),
    [hint, setHint] = useState('');
  const [expected, expect] = useState(''),
    [page, setPage] = useState('');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      const output = await api<{ id: string; tickets?: number; events?: number }>(
        paste ? 'import' : 'observe',
        { project: board.project.id },
        paste
          ? { text: content, page }
          : { channel: 'manual', kind: 'feedback', message: content, stack: hint, expected, page },
      );
      ticket(output.id);
      toast(
        output.events && output.events > 1
          ? '识别 ' + output.events + ' 次报错，归并为 ' + output.tickets + ' 个问题'
          : '已记录到 ' + board.project.title + ' · ' + output.id,
      );
    });
  };
  return (
    <Modal title="录入问题" busy={busy} close={close}>
      <form onSubmit={submit}>
        <div className="segments">
          <button type="button" aria-pressed={paste} onClick={() => setPaste(true)}>
            <SquareTerminal />
            粘贴报错
          </button>
          <button type="button" aria-pressed={!paste} onClick={() => setPaste(false)}>
            <FileInput />
            手动反馈
          </button>
        </div>
        <label>
          {paste ? '调用堆栈、构建日志或多条报错' : '遇到了什么问题？'}
          <textarea
            className={paste ? 'paste-box' : ''}
            data-focus
            required
            maxLength={paste ? 28000 : 1100}
            value={content}
            onChange={(e) => type(e.target.value)}
            placeholder={
              paste
                ? 'TypeError: Cannot read properties of undefined\n    at Checkout (src/Checkout.tsx:28:12)\n\n也可以粘贴 POST /api/orders 500'
                : '例如，修改数量后，合计金额没有更新。'
            }
          />
        </label>
        {!paste && (
          <>
            <label>
              预期结果
              <input
                value={expected}
                maxLength={500}
                onChange={(e) => expect(e.target.value)}
                placeholder="数量变化后实时更新合计"
              />
            </label>
            <label>
              关联源码位置（可选）
              <input value={hint} onChange={(e) => setHint(e.target.value)} placeholder="src/Cart.tsx:42" />
            </label>
          </>
        )}
        <label>
          页面地址（可选）
          <input
            type="url"
            value={page}
            onChange={(e) => setPage(e.target.value)}
            placeholder="http://localhost:3000/cart"
          />
        </label>
        <p className="helper">
          保存到「{board.project.title}」。提交前请移除个人信息和敏感数据，原始源码仅在本机按需读取。
        </p>
        <FormError error={error} />
        <div className="buttons">
          <button type="button" onClick={close}>
            取消
          </button>
          <button className="primary" disabled={busy || !content.trim()}>
            {busy ? '正在定位…' : '定位问题'}
            <ArrowRight />
          </button>
        </div>
      </form>
    </Modal>
  );
}
function AddProject({ close, switchProject, toast }: DialogProps) {
  const { busy, error, run } = useAction();
  const [root, setRoot] = useState('');
  const [title, named] = useState('');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      const result = await api<{ id: string }>('project', {}, { root, title });
      switchProject(result.id);
      toast('项目已接入，可直接粘贴报错或启用扩展');
    });
  };
  return (
    <Modal title="接入本地项目" close={close} busy={busy}>
      <form onSubmit={submit}>
        <div className="info-box">
          <FolderOpen />
          <div>
            <strong>选择需要排查的源码目录</strong>
            <p>工作台只读扫描本机文件，跳过依赖、构建目录和符号链接。记录保存在项目之外，不改动你的源码。</p>
          </div>
        </div>
        <label>
          源码目录的绝对路径
          <input
            data-focus
            required
            value={root}
            onChange={(e) => setRoot(e.target.value)}
            placeholder={'例如 D:\\work\\my-app 或 /Users/me/my-app'}
          />
        </label>
        <label>
          项目名称（可选）
          <input
            maxLength={52}
            value={title}
            onChange={(e) => named(e.target.value)}
            placeholder="默认使用文件夹名称"
          />
        </label>
        <FormError error={error} />
        <div className="buttons">
          <button type="button" onClick={close} disabled={busy}>
            取消
          </button>
          <button className="primary" disabled={!root.trim() || busy}>
            <FolderOpen />
            {busy ? '正在建立索引…' : '建立索引'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
function Connection({ board, close, show, toast, changed }: DialogProps) {
  const p = board.project;
  const { busy, error, run } = useAction();
  const [method, select] = useState<'ext' | 'local' | 'dsh'>('ext');
  const source =
    'fetch(' +
    JSON.stringify(serviceOrigin + '/api/observe?project=' + p.id) +
    ', {\n  method: "POST",\n  headers: { "Content-Type": "application/json" },\n  body: JSON.stringify({\n    kind: "exception",\n    message: "Error: example",\n    stack: "at render (src/app.ts:28:9)"\n  })\n})';
  return (
    <Modal title="接入管理" close={close} variant="wide" busy={busy}>
      <div className="form-stack">
        <div className="setup-project">
          <div>
            <strong>
              {p.title}
              {p.demo && ' · 演练项目'}
            </strong>
            <p className="mono">{p.root}</p>
          </div>
          <button onClick={() => show({ name: 'add' })}>
            <Plus />
            接入新项目
          </button>
        </div>
        <div className="index-report">
          <span>{p.files} 个文件</span>
          <i />
          <span>{p.routes} 条后端路由</span>
          <i />
          <span>{p.modified} 个变更文件</span>
          <button
            className="text-subtle"
            disabled={busy}
            onClick={() =>
              run(async () => {
                await api('refresh', { project: p.id }, {});
                changed();
                toast('索引已更新');
              })
            }
          >
            <RefreshCcw />
            {busy ? '扫描中…' : '重新索引'}
          </button>
        </div>
        {p.notices.map((n) => (
          <p className="error-text" key={n}>
            {n}
          </p>
        ))}
        <div className="segments">
          <button aria-pressed={method === 'ext'} onClick={() => select('ext')}>
            <Puzzle />
            浏览器扩展
          </button>
          <button aria-pressed={method === 'local'} onClick={() => select('local')}>
            <Code2 />
            本地接口
          </button>
          <button aria-pressed={method === 'dsh'} onClick={() => select('dsh')}>
            <Zap />
            DSH 工具
          </button>
        </div>
        {method === 'ext' ? (
          <div className="connect-body">
            <h3>
              <span className={'dot' + (!p.activePages.length ? ' inactive' : '')} />
              {p.activePages.length ? p.activePages.length + ' 个页面近期在线' : '此项目暂未收到页面心跳'}
            </h3>
            {p.activePages.map((u) => (
              <code key={u}>{u}</code>
            ))}
            <ol>
              <li>
                在 Chrome 或 Edge 的扩展管理页启用开发者模式，加载发行目录里的 <code>extension</code> 文件夹。
              </li>
              <li>
                打开目标网页，点击 Traceway 图标，选择「{p.title}
                」，开启当前网站采集。自定义服务端口需与扩展设置一致。
              </li>
              <li>复现问题。接口失败和未捕获异常会出现在收件箱。也可选择「标记元素」反馈视觉或交互问题。</li>
            </ol>
            <p className="helper">
              只在你开启的网站采集。记录路径、错误摘要、调用位置和交互线索，不采集输入值、完整请求体或截图。可随时在扩展中停止。
            </p>
          </div>
        ) : method === 'local' ? (
          <div className="connect-body">
            <h3>从 Node.js 上报到当前项目</h3>
            <p>适合接入本地测试脚本、后端错误处理或其他编辑器插件。</p>
            <h3>导入终端日志</h3>
            <pre>
              {'node trace.mjs --port ' +
                new URL(serviceOrigin).port +
                ' --project ' +
                p.id +
                ' --file build.log'}
            </pre>
            <h3>示例上报</h3>
            <pre>{source}</pre>
            <button onClick={() => void copy(source, toast)}>
              <Copy />
              复制示例
            </button>
          </div>
        ) : (
          <div className="connect-body">
            <h3>
              <span className={'dot' + (board.dsh ? '' : ' inactive')} />
              {board.dsh ? '已在 DSH 宿主中运行' : '当前以独立服务运行'}
            </h3>
            <p>
              Windows 可用「启动寻迹-DSH版.cmd」创建独立配置。也可在 DeepSeek Harness 中安装随附的
              dsh-plugin-traceway 包，退出独立服务后重启宿主。
            </p>
            <pre>
              {
                'traceway_context       按目标取用项目上下文\ntraceway_architecture  查询架构与影响范围\ntraceway_search / source  查找与预览源码\ntraceway_rules         加载项目约定\ntraceway_requirements  读取需求与验收标准\ntraceway_list / inspect  查看问题和证据\ntraceway_tasks / claim / report  领取和交付分工\ntraceway_note / check  记录结论与开始验证'
              }
            </pre>
            <p>
              在同一项目的 DSH 聊天中直接引用 #TW-001、#REQ-001 或 #AI-001，可带入问题、需求或任务。其他 AI
              客户端还可以通过侧栏「连接 AI 工具」接入。
            </p>
          </div>
        )}
        <FormError error={error} />
        <div className="danger-row">
          <small>每个项目独立保存最近的现场和处理记录。</small>
          <button className="danger-text" onClick={() => show({ name: 'clear' })}>
            <Trash2 />
            清空记录
          </button>
        </div>
      </div>
    </Modal>
  );
}
function EditRule({ board, detail, current, show, close, changed, toast }: DialogProps) {
  const r = current.rule;
  const d = current.useCurrent ? detail : undefined;
  const { busy, error, run } = useAction();
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget));
    void run(async () => {
      const rule = {
        id: r?.id,
        name: data.name,
        hint: data.hint,
        level: data.level,
        verify: data.verify,
        owner: data.owner,
        disabled: r?.disabled,
        match: { kind: data.kind, path: data.path, status: data.status, contains: data.contains },
      };
      await api('rule', { project: board.project.id }, { rule });
      changed();
      toast('规则已保存，已重新匹配历史问题');
      show({ name: 'rules' });
    });
  };
  return (
    <Modal title={r ? '编辑定位规则' : '新建定位规则'} close={close} busy={busy}>
      <form onSubmit={submit}>
        <label>
          规则名称
          <input
            name="name"
            data-focus
            required
            maxLength={70}
            defaultValue={r?.name}
            placeholder="如：支付金额单位"
          />
        </label>
        <div className="field-grid">
          <label>
            问题类型
            <select name="kind" defaultValue={r?.match.kind || d?.kind}>
              <option value="">不限类型</option>
              {kinds.map((k) => (
                <option key={k} value={k}>
                  {kindNames[k]}
                </option>
              ))}
            </select>
          </label>
          <label>
            HTTP 状态码
            <input
              name="status"
              type="number"
              min="0"
              max="599"
              defaultValue={r?.match.status ?? d?.status}
              placeholder="不限"
            />
          </label>
          <label>
            路径（* 为通配符）
            <input
              name="path"
              defaultValue={r?.match.path || pathname(d?.event.url)}
              placeholder="/api/orders/*"
            />
          </label>
          <label>
            报错包含
            <input
              name="contains"
              maxLength={160}
              defaultValue={r?.match.contains || d?.message.split(' · ')[0]?.slice(0, 90)}
              placeholder="例如 INVALID_AMOUNT"
            />
          </label>
        </div>
        <small>填写的条件需同时成立。本地新规则优先，之后按 traceway.json 中的顺序匹配。</small>
        <label>
          排查建议
          <textarea
            required
            name="hint"
            defaultValue={r?.hint}
            maxLength={500}
            placeholder="说明常见原因、判断依据和排查动作。"
          />
        </label>
        <label>
          复测标准（可选）
          <input name="verify" maxLength={320} defaultValue={r?.verify} />
        </label>
        <div className="field-grid">
          <label>
            优先级
            <select name="level" defaultValue={r?.level}>
              <option value="">沿用默认</option>
              {Object.entries(levelNames).map(([k, v]) => (
                <option key={k} value={k}>
                  {k} · {v}
                </option>
              ))}
            </select>
          </label>
          <label>
            负责模块（可选）
            <input name="owner" maxLength={48} defaultValue={r?.owner} />
          </label>
        </div>
        <FormError error={error} />
        <div className="buttons">
          <button type="button" onClick={() => show({ name: 'rules' })}>
            取消
          </button>
          <button disabled={busy} className="primary">
            保存规则
          </button>
        </div>
      </form>
    </Modal>
  );
}
function Rules({ board, show, close, changed }: DialogProps) {
  const { busy, error, run } = useAction();
  const [deleting, ask] = useState('');
  const change = (r: Rule, remove: boolean) =>
    run(async () => {
      await api('rule', { project: board.project.id }, { rule: r, remove });
      changed();
      ask('');
    });
  return (
    <Modal title="定位规则" close={close} variant="wide" busy={busy}>
      <div className="form-stack">
        <div className="setup-project">
          <p>用项目经验补充排查建议和复测标准。保存后也会匹配已有问题。</p>
          <button className="primary" onClick={() => show({ name: 'rule' })}>
            <Plus />
            新建规则
          </button>
        </div>
        {!board.rules.length && (
          <div className="info-box">
            <Zap />
            <div>
              <b>暂未添加自定义规则</b>
              <p>仍会使用内置的 HTTP、异常和资源诊断。你可以从问题详情直接创建匹配规则。</p>
            </div>
          </div>
        )}
        {board.rules.map((r) => (
          <section key={r.id} className="rule-card">
            <div className="line-title">
              <strong>{r.name}</strong>
              {r.level && <code>{r.level}</code>}
              <span className="spacer" />
              <small>{r.fromFile ? 'traceway.json' : r.disabled ? '已停用' : '本地启用'}</small>
            </div>
            <code>
              {[r.match.kind && kindNames[r.match.kind], r.match.status, r.match.path, r.match.contains]
                .filter((v) => v !== undefined && v !== '')
                .join(' · ')}
            </code>
            <p>{r.hint}</p>
            {!r.fromFile && (
              <div className="buttons">
                {deleting === r.id ? (
                  <>
                    <button onClick={() => ask('')}>取消</button>
                    <button className="danger-text" disabled={busy} onClick={() => change(r, true)}>
                      确认删除规则
                    </button>
                  </>
                ) : (
                  <>
                    <button onClick={() => show({ name: 'rule', rule: r })}>编辑</button>
                    <button onClick={() => change({ ...r, disabled: !r.disabled }, false)}>
                      {r.disabled ? '启用' : '停用'}
                    </button>
                    <button aria-label="删除规则" className="icon" onClick={() => ask(r.id)}>
                      <Trash2 />
                    </button>
                  </>
                )}
              </div>
            )}
          </section>
        ))}
        <FormError error={error} />
        <small>
          要让其他开发者复用规则，可将声明式规则放入项目根目录的 traceway.json，再重新索引。文件规则在这里只读。
        </small>
      </div>
    </Modal>
  );
}
export function scenarioFor(d?: Detail) {
  if (!d || d.event.channel !== 'demo') return 'payment';
  if (d.kind === 'resource') return 'image';
  if (d.kind === 'exception') return d.message.includes('percent') ? 'coupon' : 'address';
  if (d.event.url?.endsWith('reviews')) return 'reviews';
  if (d.event.url?.endsWith('items')) return 'cart';
  return 'payment';
}
function Lab({ board, detail, current, close, changed, ticket }: DialogProps) {
  const [scenario, select] = useState(scenarioFor(detail)),
    [fixed, fix] = useState(!!current.fixed);
  const [result, setResult] = useState<{ ok: boolean; message: string; id?: string; status?: number }>();
  const { error, busy, run } = useAction();
  const labels: Record<string, string> = {
    payment: '提交支付',
    coupon: '使用优惠券',
    cart: '加入购物车',
    reviews: '查看商品评价',
    image: '加载商品图片',
    address: '计算送达时间',
  };
  const go = () =>
    run(async () => {
      const r = await api<{ ok: boolean; message: string; id?: string; status?: number }>(
        'lab',
        { project: board.project.id },
        { scenario, fixed },
      );
      setResult(r);
      changed();
    });
  const same = detail?.event.channel === 'demo' && scenario === scenarioFor(detail);
  return (
    <Modal title="演练场" close={close} busy={busy}>
      <div className="form-stack">
        <p>在本机运行示例代码和接口。所有操作只作用于星野商城演练项目。</p>
        <label>
          复现场景
          <select
            value={scenario}
            onChange={(e) => {
              select(e.target.value);
              setResult(undefined);
            }}
          >
            {Object.entries(labels).map(([id, s]) => (
              <option key={id} value={id}>
                {s}
              </option>
            ))}
          </select>
        </label>
        <div className="segments">
          <button
            aria-pressed={!fixed}
            disabled={busy}
            onClick={() => {
              fix(false);
              setResult(undefined);
            }}
          >
            故障版本
          </button>
          <button
            aria-pressed={fixed}
            disabled={busy}
            onClick={() => {
              fix(true);
              setResult(undefined);
            }}
          >
            修复版本
          </button>
        </div>
        {scenario === 'payment' ? (
          <div className="order">
            <div className="order-id">
              <span>订单 #1086</span>
              <strong>¥ 128.50</strong>
            </div>
            <pre>
              <span className={fixed ? 'green' : 'red'}>
                {fixed ? 'amount = Math.round(order.total * 100)' : 'amount = order.total'}
              </span>
              {'\nPOST /api/orders/1086/pay\n{ "amount": ' + (fixed ? '12850' : '128.5') + ' }'}
            </pre>
            <small>支付服务以分为单位接收整数。这里不会发起真实支付。</small>
          </div>
        ) : (
          <p className="helper">故障版本用于重现错误，修复版本运行同一模块中的修正分支。</p>
        )}
        {fixed && (!same || detail?.state !== 'checking') && (
          <p className="helper">如需保存前后对比，请在原问题中先开始验证。</p>
        )}
        {result && (
          <div className={'verify-signal ' + (result.ok ? 'passed' : 'failed')} role="status">
            {result.ok ? <CircleCheck /> : <CircleAlert />}
            <div>
              <b>{result.status ? 'HTTP ' + result.status : result.ok ? '演练通过' : '捕获异常'}</b>
              <p>{result.message}</p>
            </div>
          </div>
        )}
        <FormError error={error} />
        <div className="buttons">
          {result?.id && (
            <button onClick={() => ticket(result.id!)}>
              查看问题 <ArrowRight />
            </button>
          )}
          {result?.ok && same && detail && (
            <button onClick={() => ticket(detail.id, true)}>
              查看复测结果 <ArrowRight />
            </button>
          )}
          <button className="primary" onClick={go} disabled={busy}>
            <Play />
            {busy ? '执行中…' : labels[scenario]}
          </button>
        </div>
      </div>
    </Modal>
  );
}
function Clear({ board, changed, close, toast }: DialogProps) {
  const { busy, error, run } = useAction();
  return (
    <Modal title="清空项目的问题记录？" close={close} busy={busy}>
      <div className="form-stack">
        <p>
          将永久删除「{board.project.title}」中的 {board.entries.length}{' '}
          条问题、现场和处理记录。保留定位规则和项目源码。
        </p>
        <FormError error={error} />
        <div className="buttons">
          <button onClick={close} data-focus>
            取消
          </button>
          <button
            className="danger-text"
            disabled={busy}
            onClick={() =>
              run(async () => {
                await api('clear', { project: board.project.id }, { confirm: board.project.id });
                changed();
                close();
                toast('当前项目的问题记录已清空');
              })
            }
          >
            确认清空记录
          </button>
        </div>
      </div>
    </Modal>
  );
}
export function Dialogs(props: DialogProps) {
  const { current, close, detail, toast } = props;
  switch (current.name) {
    case 'lookup':
      return <Lookup {...props} />;
    case 'capture':
      return <ImportForm {...props} />;
    case 'connect':
      return <Connection {...props} />;
    case 'add':
      return <AddProject {...props} />;
    case 'rule':
      return <EditRule {...props} />;
    case 'rules':
      return <Rules {...props} />;
    case 'lab':
      return <Lab {...props} />;
    case 'clear':
      return <Clear {...props} />;
    case 'brief':
      return (
        <Modal title="诊断简报" close={close} variant="wide">
          <div className="form-stack">
            <pre className="brief-preview">{detail?.brief}</pre>
            <div className="buttons">
              <button onClick={() => detail && download(detail.brief, detail.id + '.md')}>
                <Download />
                导出 Markdown
              </button>
              <button className="primary" onClick={() => detail && copy(detail.brief, toast, '已复制诊断简报')}>
                <Copy />
                复制简报
              </button>
            </div>
          </div>
        </Modal>
      );
    case 'shortcuts':
      return (
        <Modal title="键盘快捷键" close={close}>
          <div className="keys">
            {[
              ['快速查找问题或操作', 'Ctrl / ⌘ + K'],
              ['搜索当前列表', '/'],
              ['上一条 / 下一条', 'K / J'],
              ['切换详情页签', '1 – 4'],
              ['录入问题', 'N'],
              ['准备 AI 任务', 'A'],
              ['手动定位或检索源码', 'L'],
              ['打开或退出问题地图', 'G'],
              ['复制诊断简报', 'C'],
              ['关闭弹窗或返回列表', 'Esc'],
              ['查看快捷键', '?'],
            ].map(([item, key]) => (
              <div key={key}>
                {item}
                <kbd>{key}</kbd>
              </div>
            ))}
          </div>
        </Modal>
      );
    default:
      return null;
  }
}
