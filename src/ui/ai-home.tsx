import { useEffect, useState } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  Braces,
  Check,
  ChevronRight,
  CircleDot,
  CodeXml,
  Copy,
  GitBranch,
  GitFork,
  Inbox,
  Paperclip,
  Plus,
  Puzzle,
  ScanLine,
  ShieldCheck,
  Waypoints,
  Workflow,
  X,
  Zap,
} from 'lucide-react';
import { type Strategy, type Guideline, roles, roleNames, workNames, workflowNames } from '../shared/work';
import { type ProjectTools, ModeSelect, useLoad } from './ai-compose';
import { age, api, copy, FormError, Modal, Priority, useAction } from './common';
import { CurrentChat } from './native';

function Constellation() {
  return (
    <svg className="constellation" viewBox="0 0 410 162" fill="none" aria-hidden>
      <defs>
        <linearGradient id="pulse-line" x1="0" x2="410" gradientUnits="userSpaceOnUse">
          <stop stopColor="#678ded" stopOpacity=".05" />
          <stop offset=".55" stopColor="#42c5af" />
          <stop offset="1" stopColor="#91a4ff" stopOpacity=".2" />
        </linearGradient>
        <radialGradient id="lamp">
          <stop stopColor="#52dbbc" stopOpacity=".42" />
          <stop offset="1" stopColor="#52dbbc" stopOpacity="0" />
        </radialGradient>
      </defs>
      {[
        'M4 84 H98 Q114 84 125 73 L153 45 Q160 38 172 38 H214 L257 80 H400',
        'M54 12 H110 L178 80 H258 L303 35 H406',
        'M96 150 H136 L206 80 H258 L318 140 H410',
        'M26 120 H100 L144 76 H210 L255 121 H296 L378 39',
        'M114 3 L160 49 H199 L242 92 H320 L374 146',
        'M120 105 H157 L200 62 H233 L269 26 H331 L357 0',
      ].map((d, i) => (
        <g key={d}>
          <path d={d} stroke="url(#pulse-line)" opacity={i % 2 ? 0.36 : 0.68} strokeWidth={i % 2 ? 1 : 1.4} />
          <path
            d={d}
            className="spark-path"
            pathLength="100"
            strokeWidth="2"
            strokeLinecap="round"
            style={{ animationDelay: -(i * 0.57) + 's' }}
          />
        </g>
      ))}
      <circle cx="257" cy="80" r="72" fill="url(#lamp)" />
      {[15, 34, 53].map((r) => (
        <circle cx="257" cy="80" r={r} key={r} stroke="var(--accent)" opacity={r === 15 ? 0.65 : 0.22} />
      ))}
      {[
        [110, 12],
        [156, 43],
        [214, 38],
        [178, 80],
        [257, 80],
        [303, 35],
        [318, 140],
        [296, 121],
        [320, 92],
        [374, 146],
        [206, 80],
        [331, 26],
        [136, 150],
      ].map(([x, y], i) => (
        <circle
          key={i}
          cx={x}
          cy={y}
          r={i === 4 ? 7 : 3.3}
          stroke="var(--tint)"
          strokeWidth="2"
          fill={i % 3 === 1 ? 'var(--accent)' : 'var(--blue)'}
        />
      ))}
    </svg>
  );
}
export function Home(
  props: ProjectTools & { inbox: () => void; capture: () => void; map: () => void; draft: (v: string) => void },
) {
  const { board, studio, work, compose, issue, architecture, agentRules, connect, mcp } = props;
  const storage = 'tw-intent:' + board.project.id;
  const [goal, type] = useState(() => sessionStorage.getItem(storage) || '');
  const [mode, set] = useState<Strategy>('ask');
  const [attachments, attach] = useState<string[]>([]);
  const list = board.entries.filter((e) => !['resolved', 'muted'].includes(e.state));
  const tasks = studio.work
    .filter((w) => !['accepted', 'stopped'].includes(w.state))
    .sort(
      (a, b) =>
        Number(b.state === 'blocked') - Number(a.state === 'blocked') ||
        Number(b.state === 'review') - Number(a.state === 'review') ||
        b.updated - a.updated,
    );
  const start = () => compose({ goal, tickets: attachments, strategy: mode });
  const toggled = (id: string) =>
    attach((old) => (old.includes(id) ? old.filter((v) => v !== id) : [...old, id].slice(0, 8)));
  useEffect(() => {
    sessionStorage.setItem(storage, goal);
  }, [storage, goal]);
  const nodeCount = board.project.files;
  return (
    <main className="ai-home scroll-page">
      <div className="home-core">
        <div className="home-hero">
          <Constellation />
          <div className="home-kicker">
            <span className="dot" />
            {board.project.title}
            <span>/</span>
            {studio.host.connected ? 'DSH 会话已连接' : '本地工作区'}
          </div>
          <h1>
            想让 AI 帮你解决什么<span>？</span>
          </h1>
          <p>写下目标，或选中下面的问题。寻迹会先找出相关代码和项目约定。</p>
        </div>
        <CurrentChat />
        <section className="goal-box">
          <textarea
            aria-label="向 AI 描述目标"
            value={goal}
            maxLength={2200}
            onChange={(e) => type(e.target.value)}
            placeholder="比如，支付失败时保留原表单，找出影响范围，修好后验证重试…"
            onKeyDown={(e) => {
              if (!e.nativeEvent.isComposing && e.key === 'Enter' && (e.ctrlKey || e.metaKey)) start();
            }}
          />
          {attachments.length > 0 && (
            <div className="attachments">
              {attachments.map((id) => (
                <button
                  key={id}
                  title={board.entries.find((e) => e.id === id)?.title}
                  onClick={() => toggled(id)}
                >
                  <Paperclip />
                  {id}
                  <X />
                </button>
              ))}
            </div>
          )}
          <div className="goal-actions">
            <ModeSelect value={mode} change={set} compact />
            <span className="spacer" />
            <button className="text-subtle discuss-first" onClick={() => props.draft(goal)}>
              先聊需求
            </button>
            <button className="primary" onClick={start}>
              准备上下文
              <ArrowRight />
            </button>
          </div>
        </section>
        <div className="home-tools">
          <button onClick={props.capture}>
            <span className="home-icon violet">
              <Braces />
            </span>
            <span>
              <b>粘贴报错</b>
              <small>堆栈与编译日志</small>
            </span>
            <ChevronRight />
          </button>
          <button onClick={connect}>
            <span className="home-icon coral">
              <ScanLine />
            </span>
            <span>
              <b>网页标记</b>
              <small>
                {board.project.activePages.length
                  ? board.project.activePages.length + ' 个页面在线'
                  : '开启采集和元素标注'}
              </small>
            </span>
            <ChevronRight />
          </button>
          <button onClick={() => architecture()}>
            <span className="home-icon azure">
              <GitFork />
            </span>
            <span>
              <b>项目架构</b>
              <small>
                {nodeCount} 个文件 · {board.project.routes} 条路由
              </small>
            </span>
            <ChevronRight />
          </button>
          <button onClick={agentRules}>
            <span className="home-icon">
              <Zap />
            </span>
            <span>
              <b>Agent 规则</b>
              <small>{studio.rules.filter((r) => !r.disabled).length} 条启用 · 按任务加载</small>
            </span>
            <ChevronRight />
          </button>
        </div>
        <div className="home-columns">
          <section className="home-section">
            <div className="subhead">
              <h3>
                <Inbox />
                待处理的问题 <small>{list.length}</small>
              </h3>
              <button className="text-subtle" onClick={props.inbox}>
                收件箱
                <ArrowUpRight />
              </button>
            </div>
            <div className="home-list">
              {list.slice(0, 5).map((e) => (
                <div key={e.id} className="home-row">
                  <button className="home-row-name" onClick={() => issue(e.id)}>
                    <Priority level={e.level} />
                    <span>
                      <strong>{e.title}</strong>
                      <small>
                        {e.file || e.page || e.id} · {e.count} 次
                      </small>
                    </span>
                  </button>
                  <button
                    aria-label={(attachments.includes(e.id) ? '移除 ' : '附加 ') + e.id}
                    title="将问题附加到上方目标"
                    aria-pressed={attachments.includes(e.id)}
                    className="icon attach-btn"
                    onClick={() => toggled(e.id)}
                  >
                    {attachments.includes(e.id) ? <Check /> : <Plus />}
                  </button>
                </div>
              ))}
              {!list.length && (
                <div className="small-empty">
                  <CircleDot />
                  <b>还没有待处理的问题</b>
                  <p>可以先提一个关于项目的问题，也可以粘贴报错。</p>
                  <button onClick={props.capture}>录入问题</button>
                </div>
              )}
            </div>
            {list.length > 0 && (
              <button className="link home-map" onClick={props.map}>
                <Waypoints />
                查看问题地图
                <ArrowRight />
              </button>
            )}
          </section>
          <section className="home-section">
            <div className="subhead">
              <h3>
                <Workflow />
                协作进展 <small>{tasks.length}</small>
              </h3>
              <button className="text-subtle" onClick={() => work()}>
                全部任务
                <ArrowUpRight />
              </button>
            </div>
            {tasks.length ? (
              <div className="home-list">
                {tasks.slice(0, 4).map((w) => (
                  <button className="home-task" key={w.id} onClick={() => work(w.id)}>
                    <div className="line-title">
                      <span className={'work-state ' + w.state}>{workNames[w.state]}</span>
                      <code>{w.id}</code>
                      <span className="spacer" />
                      <small>{age(w.updated)}</small>
                    </div>
                    <strong>{w.title}</strong>
                    <div className="task-progress">
                      {Array.from({ length: w.total }, (_, i) => (
                        <i key={i} className={i < w.done ? 'finished' : ''} />
                      ))}
                    </div>
                    {w.waiting && <p className="warm-note">等你决定 · {w.waiting}</p>}
                    <small>
                      {workflowNames[w.strategy]} · {w.done}/{w.total} 已交付
                    </small>
                  </button>
                ))}
              </div>
            ) : (
              <div className="collab-empty">
                <div className="mini-flow">
                  <div>
                    <span>
                      <ScanLine />
                    </span>
                    <span>
                      <GitBranch />
                    </span>
                  </div>
                  <ArrowRight />
                  <span className="hub">
                    <CodeXml />
                  </span>
                  <ArrowRight />
                  <div>
                    <span>
                      <ShieldCheck />
                    </span>
                    <span>
                      <Check />
                    </span>
                  </div>
                </div>
                <b>把一个目标交给多个 Agent</b>
                <p>先并行复现和分析影响，再由一个 Agent 实现，最后分别审查和验证。</p>
                <button
                  onClick={() =>
                    compose({
                      strategy: 'team',
                      goal: list[0] ? '定位并解决 ' + list[0].title : '',
                      tickets: list[0] ? [list[0].id] : [],
                    })
                  }
                >
                  准备协作任务
                  <ArrowRight />
                </button>
              </div>
            )}
            <button className="link home-map" onClick={mcp}>
              <Puzzle />
              连接其他 AI 工具
              <ArrowRight />
            </button>
          </section>
        </div>
      </div>
    </main>
  );
}

export function Guidelines({ board, studio, close, refresh, toast }: ProjectTools & { close: () => void }) {
  const [edit, set] = useState<Guideline>(),
    [erase, ask] = useState(''),
    [words, type] = useState('');
  const { busy, error, run } = useAction();
  const change = (body: unknown) =>
    run(async () => {
      await api('instructions', { project: board.project.id }, body);
      set(undefined);
      ask('');
      refresh();
      toast('Agent 规则已保存');
    });
  const start = (r?: Guideline) => {
    set(
      r || { id: '', title: '', body: '', path: '', roles: [], keywords: [], disabled: false, fromFile: false },
    );
    type(r?.keywords.join('，') || '');
  };
  return (
    <Modal
      title={edit ? '编辑 Agent 规则' : 'Agent 规则'}
      close={close}
      busy={busy}
      variant="wide rules-dialog"
    >
      {edit ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void change({
              rule: {
                ...edit,
                keywords: words
                  .split(/[,，\n]/)
                  .map((s) => s.trim())
                  .filter(Boolean),
              },
            });
          }}
        >
          <label>
            约定标题
            <input
              required
              data-focus
              value={edit.title}
              maxLength={64}
              onChange={(e) => set({ ...edit, title: e.target.value })}
              placeholder="例如，支付模块的金额单位"
            />
          </label>
          <label>
            交给 Agent 的要求
            <textarea
              required
              maxLength={1000}
              value={edit.body}
              onChange={(e) => set({ ...edit, body: e.target.value })}
              placeholder="请复用 money.toCents，在边界转换一次；提交前覆盖小数金额和零金额。"
            />
          </label>
          <div className="field-grid">
            <label>
              适用文件（可选）
              <input
                value={edit.path}
                placeholder="src/checkout/*"
                maxLength={180}
                onChange={(e) => set({ ...edit, path: e.target.value })}
              />
            </label>
            <label>
              任一关键词（逗号分隔）
              <input value={words} onChange={(e) => type(e.target.value)} placeholder="支付，结算，金额" />
            </label>
          </div>
          <div className="role-ticks">
            <h4>适用角色 · 不选代表通用</h4>
            {roles.map((r) => (
              <label key={r} className="tick">
                <input
                  type="checkbox"
                  checked={edit.roles.includes(r)}
                  onChange={() =>
                    set({
                      ...edit,
                      roles: edit.roles.includes(r) ? edit.roles.filter((k) => k !== r) : [...edit.roles, r],
                    })
                  }
                />
                {roleNames[r]}
              </label>
            ))}
          </div>
          <FormError error={error} />
          <div className="buttons">
            <button type="button" onClick={() => set(undefined)}>
              返回
            </button>
            <button disabled={busy} className="primary">
              保存约定
            </button>
          </div>
        </form>
      ) : (
        <div className="form-stack">
          <div className="setup-project">
            <p>任务按目标、文件和角色取用约定。你可以在派发前逐条排除。</p>
            <button className="primary" onClick={() => start()}>
              <Plus />
              新增约定
            </button>
          </div>
          <label className="tick auto-rule">
            <input
              type="checkbox"
              disabled={busy}
              checked={studio.autoInject}
              onChange={(e) => change({ autoInject: e.target.checked })}
            />
            <span>
              <b>在同一项目的普通 DSH 聊天中自动加载</b>
              <small>仅首步加载匹配的通用规则。关闭后仍可在任务中选择，或由 Agent 主动调用工具读取。</small>
            </span>
          </label>
          {studio.warnings.map((w) => (
            <p key={w} className="warm-note">
              {w}
            </p>
          ))}
          {!studio.rules.length && (
            <div className="small-empty">
              <Zap />
              <p>先把团队里反复提醒 AI 的一件事写下来。例如“更改 API 时同步检查调用端和测试”。</p>
            </div>
          )}
          {studio.rules.map((r) => (
            <section key={r.id} className="rule-card">
              <div className="line-title">
                <strong>{r.title}</strong>
                <span className="spacer" />
                <small>{r.fromFile ? 'traceway.json' : r.disabled ? '已停用' : '已启用'}</small>
              </div>
              <code>
                {[r.roles.map((role) => roleNames[role]).join('、') || '通用', r.path, r.keywords.join(' / ')]
                  .filter(Boolean)
                  .join(' · ')}
              </code>
              <p>{r.body}</p>
              {!r.fromFile && (
                <div className="buttons">
                  {erase === r.id ? (
                    <>
                      <button onClick={() => ask('')}>取消</button>
                      <button className="danger-text" onClick={() => change({ rule: r, remove: true })}>
                        确定删除
                      </button>
                    </>
                  ) : (
                    <>
                      <button onClick={() => start(r)}>编辑</button>
                      <button onClick={() => change({ rule: { ...r, disabled: !r.disabled } })}>
                        {r.disabled ? '启用' : '停用'}
                      </button>
                      <button onClick={() => ask(r.id)}>删除</button>
                    </>
                  )}
                </div>
              )}
            </section>
          ))}
          <FormError error={error} />
          <small>共享约定可写入项目根目录 traceway.json 的 agentRules。工作台不会改写项目文件。</small>
        </div>
      )}
    </Modal>
  );
}
export function Integration({ board, toast, close }: ProjectTools & { close: () => void }) {
  const { data, error } = useLoad<{ command: string; args: string[] }>('mcp-config', board.project.id, 0);
  const [write, allow] = useState(false),
    [toml, set] = useState(false);
  const v = data ? { ...data, args: [...data.args, ...(write ? ['--collaborate'] : [])] } : null;
  const config = v
    ? toml
      ? '[mcp_servers.traceway]\ncommand = "node"\nargs = ' + JSON.stringify(v.args)
      : JSON.stringify({ mcpServers: { traceway: v } }, null, 2)
    : '';
  return (
    <Modal title="连接 AI 工具" close={close} variant="wide">
      <div className="form-stack">
        <div className="info-box">
          <Puzzle />
          <div>
            <b>MCP · {board.project.title}</b>
            <p>
              启动本地服务后，把下方配置放进 AI 客户端的 MCP
              配置中。此连接固定到当前项目，可按需读取源码摘录、问题和项目规则。
            </p>
          </div>
        </div>
        <div className="segments">
          <button onClick={() => set(false)} aria-pressed={!toml}>
            通用 JSON
          </button>
          <button onClick={() => set(true)} aria-pressed={toml}>
            Codex TOML
          </button>
        </div>
        <label className="tick">
          <input type="checkbox" checked={write} onChange={(e) => allow(e.target.checked)} />
          允许领取分工、提交结果、写入记录和开始验证
        </label>
        <FormError error={error} />
        <pre>{config || '正在读取本机路径…'}</pre>
        <div className="buttons">
          <button className="primary" disabled={!config} onClick={() => void copy(config, toast, '配置已复制')}>
            <Copy />
            复制配置
          </button>
        </div>
        <p>
          连接后可以直接说“先用 traceway_context 查看这次任务，再用 traceway_architecture
          核对影响范围”。开启协作权限后，多个 Agent 可分别领取同一任务的就绪分工。
        </p>
        <small>
          同一台电脑上的客户端使用本机路径。若迁移了发行目录或修改端口，请重新复制。启用后，AI
          客户端会按自己的模型和数据设置处理读取的内容。
        </small>
      </div>
    </Modal>
  );
}
