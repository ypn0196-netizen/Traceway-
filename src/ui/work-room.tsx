import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BadgeCheck,
  Bot,
  CheckCheck,
  ChevronRight,
  CircleCheck,
  CircleDashed,
  CircleHelp,
  ClipboardCopy,
  Clock3,
  Copy,
  Download,
  FileDiff,
  MessageSquare,
  MessagesSquare,
  Plus,
  RefreshCw,
  RotateCcw,
  Send,
  Square,
  Users,
  Workflow,
} from 'lucide-react';
import {
  duties,
  jobNames,
  roleNames,
  workflowNames,
  workNames,
  type Job,
  type Outcome,
  type Role,
  type Work,
} from '../shared/work';
import { age, api, copy, download, FormError, Modal, useAction, when } from './common';
import { type ProjectTools, useLoad } from './ai-compose';
import { ToDsh, useDsh } from './native';

type Command = 'comment' | 'retry' | 'rework' | 'accept' | 'stop' | 'submit' | 'claim' | 'dispatch';
const names = {
  comment: '补充决定',
  retry: '重试分工',
  rework: '退回修改',
  accept: '验收任务',
  stop: '停止任务',
  submit: '回填交付',
  claim: '领取分工',
  dispatch: '派发到 DSH',
};
function WorkAction({
  w,
  j,
  action,
  close,
  ...props
}: ProjectTools & { w: Work; j: Job; action: Command; close: () => void }) {
  const { busy, error, run } = useAction();
  const [msg, type] = useState(''),
    [files, setFiles] = useState(''),
    [evidence, proof] = useState(''),
    [owner, who] = useState('外部 Agent');
  const [outcome, choose] = useState<Outcome>('done'),
    [question, ask] = useState('');
  const post = () =>
    run(async () => {
      const result = await api<{ prompt?: string }>(
        'team',
        { project: props.board.project.id, id: w.id },
        {
          action,
          role: j.role,
          runId: j.runId,
          owner,
          confirm: true,
          text: msg,
          result: { outcome, summary: msg, files: files.split('\n'), evidence: evidence.split('\n'), question },
        },
      );
      props.refresh();
      close();
      if (result.prompt) await copy(result.prompt, props.toast, '已领取并复制完整分工，可粘贴给 AI');
      else props.toast('已更新协作记录');
    });
  return (
    <Modal title={names[action] + ' · ' + w.id} close={close} busy={busy}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void post();
        }}
      >
        {action === 'dispatch' ? (
          <>
            <p>
              将以创建任务时保存的上下文和规则，在「{props.board.project.title}」中启动 {w.jobs.length} 个独立
              DSH 会话。
              {w.packet.input.strategy !== 'ask'
                ? '实现者可修改项目，其他角色按分工分析、审查或执行测试。'
                : '本次仅作分析。'}
            </p>
            <pre className="brief-preview">
              {w.packet.body +
                '\n\n' +
                w.packet.rules
                  .filter((r) => !w.packet.input.skipRules.includes(r.id))
                  .map((r) => r.title + ' · ' + r.body)
                  .join('\n')}
            </pre>
          </>
        ) : action === 'claim' ? (
          <>
            <p>
              将「{roleNames[j.role]}」标记为执行中并复制本轮指令。手动方式需你把指令交给对应
              AI，再把结果填回来。
            </p>
            <label>
              执行者
              <input data-focus required maxLength={60} value={owner} onChange={(e) => who(e.target.value)} />
            </label>
          </>
        ) : action === 'stop' ? (
          <p>
            停止后续派发，并请求取消正在运行的 DSH 会话。外部 Agent 需要在各自的客户端停止。已有改动将保留。
          </p>
        ) : (
          <>
            {action === 'submit' && (
              <label>
                结论
                <select value={outcome} onChange={(e) => choose(e.target.value as Outcome)}>
                  <option value="done">已交付</option>
                  <option value="blocked">需要人补充</option>
                  <option value="failed">验证失败或需返工</option>
                </select>
              </label>
            )}
            {action === 'retry' && (
              <div className="info-box">
                <RefreshCw />
                <p>
                  仅重试「{roleNames[j.role]}」并重新安排受影响的下游步骤。
                  {w.mode === 'dsh' ? '确认后会在 DSH 中创建新会话。' : ''}
                </p>
              </div>
            )}
            {action === 'rework' && (
              <p>
                保留已完成的定位分析，退回{w.packet.input.strategy === 'ask' ? '方案顾问' : '实现者'}
                并重做下游验证。{w.mode === 'dsh' ? '确认后会再次派发 DSH 会话。' : ''}
              </p>
            )}
            {action === 'accept' && (
              <p>
                {w.packet.input.strategy === 'ask'
                  ? '只读分析验收后，关联的问题仍保留原状态。'
                  : '确认你已核对实际效果。验收会同步关闭仍在待验证的关联问题。'}
              </p>
            )}
            {action === 'comment' && <p>后续分工与重试会带上这条决定。已经执行中的角色不会被中途打断。</p>}
            <label>
              {action === 'submit'
                ? '结论与交付说明'
                : action === 'accept'
                  ? '已实际验证的结果'
                  : action === 'rework'
                    ? '哪里需要调整？'
                    : '给后续 Agent 的补充'}
              <textarea
                data-focus
                required={action !== 'retry'}
                maxLength={action === 'submit' ? 4000 : 1200}
                value={msg}
                onChange={(e) => type(e.target.value)}
              />
            </label>
            {action === 'submit' && (
              <>
                <label>
                  涉及文件（每行一处）
                  <textarea
                    className="short"
                    value={files}
                    onChange={(e) => setFiles(e.target.value)}
                    placeholder="src/pay.ts:36"
                  />
                </label>
                <label>
                  实际证据（每行一项）
                  <textarea
                    className="short"
                    value={evidence}
                    onChange={(e) => proof(e.target.value)}
                    placeholder="测试命令、退出状态、复测结果…"
                  />
                </label>
                {outcome === 'blocked' && (
                  <label>
                    请用户决定什么？
                    <input required value={question} onChange={(e) => ask(e.target.value)} />
                  </label>
                )}
              </>
            )}
          </>
        )}
        <FormError error={error} />
        <div className="buttons">
          <button type="button" onClick={close}>
            取消
          </button>
          <button className={action === 'stop' ? 'danger-text' : 'primary'} disabled={busy}>
            {action === 'claim' ? '领取并复制指令' : '确认' + names[action]}
          </button>
        </div>
      </form>
    </Modal>
  );
}
function JobCard({ job, active, pick }: { job: Job; active: boolean; pick: () => void }) {
  const Icon =
    job.status === 'done'
      ? CircleCheck
      : job.status === 'blocked' || job.status === 'failed'
        ? CircleHelp
        : job.status === 'running'
          ? Bot
          : CircleDashed;
  return (
    <button aria-pressed={active} className={'agent-card ' + job.status} onClick={pick}>
      <span>
        <Icon />
        <b>{roleNames[job.role]}</b>
      </span>
      <small>
        {jobNames[job.status]}
        {job.attempt > 1 ? ' · 第 ' + job.attempt + ' 轮' : ''}
      </small>
    </button>
  );
}
function Task({ w, ...props }: ProjectTools & { w: Work }) {
  const native = useDsh();
  const [note, type] = useState(''),
    [to, target] = useState('all');
  const post = useAction();
  const scan = useAction();
  const [role, set] = useState<Role>(),
    [action, ask] = useState<Command>();
  const [preview, visible] = useState(false);
  const active =
    w.jobs.find((j) => j.role === role) ||
    w.jobs.find((j) => j.status === 'blocked' || j.status === 'failed') ||
    w.jobs.find((j) => j.status === 'ready' || j.status === 'running') ||
    w.jobs.at(-1)!;
  const prompt = useLoad<{ prompt: string }>('assignment', props.board.project.id, props.board.revision, {
    id: w.id,
    role: active.role,
  });
  const terminal = ['accepted', 'stopped'].includes(w.state);
  const by = (key: Role) => w.jobs.find((j) => j.role === key)!;
  const group = (ids: Role[]) => (
    <div className="agent-column">
      {ids.map((key) => (
        <JobCard key={key} job={by(key)} active={active.role === key} pick={() => set(key)} />
      ))}
    </div>
  );
  const input = w.packet.input;
  const canRework =
    input.strategy !== 'ask' &&
    by('implement')?.status === 'done' &&
    !w.jobs.some((j) => j.status === 'running') &&
    w.state === 'blocked';
  const linked = input.tickets.map((id) => props.board.entries.find((e) => e.id === id)).filter(Boolean);
  const agentRules = w.packet.rules.filter(
    (r) => !input.skipRules.includes(r.id) && (!r.roles.length || r.roles.includes(active.role)),
  );
  return (
    <div className="work-content">
      <div className="line-title">
        <code>{w.id}</code>
        <span className={'work-state ' + w.state}>{workNames[w.state]}</span>
        <small>{w.mode === 'dsh' ? 'DSH 会话' : '手动 / MCP'}</small>
        <span className="spacer" />
        <button
          className="icon"
          aria-label="导出任务"
          onClick={() =>
            download(
              [
                w.packet.body,
                '## 交付记录',
                ...w.jobs.map(
                  (j) =>
                    roleNames[j.role] +
                    ' · ' +
                    jobNames[j.status] +
                    '\n' +
                    (j.result?.summary || '') +
                    '\n' +
                    (j.result?.evidence.join('\n') || ''),
                ),
                '## 补充与验收',
                ...(w.lastCheck
                  ? [
                      '核对源码 · ' + when(w.lastCheck.at, true) + ' · ' + w.lastCheck.count + ' 个文件变化',
                      ...w.lastCheck.rows.map((r) => r.status + ' ' + r.file),
                    ]
                  : []),
                ...w.history.filter((h) => h.kind === 'human').map((h) => h.text),
              ].join('\n\n'),
              w.id + '.md',
            )
          }
        >
          <Download />
        </button>
      </div>
      <h2>{input.goal}</h2>
      {input.acceptance && (
        <p className="acceptance">
          <b>验收条件</b>
          {input.acceptance}
        </p>
      )}
      <div className="work-links">
        {native.on && input.origin && (
          <button className="link" onClick={() => native.open(input.origin!.session)}>
            <MessageSquare />
            来源 · {input.origin.title}
            <ChevronRight />
          </button>
        )}
        {linked.map((e) => (
          <button className="link" key={e!.id} onClick={() => props.issue(e!.id)}>
            {e!.id} · {e!.title}
            <ChevronRight />
          </button>
        ))}
      </div>
      <div className="work-actions">
        <ToDsh
          title={w.id + ' · ' + input.goal.slice(0, 80)}
          source="任务进展与交付证据"
          label="交接到 DSH"
          target={input.origin?.session}
          text={[
            '请结合 #' + w.id + ' 核对这轮交付，优先指出未解决的风险。',
            input.goal,
            input.acceptance && '验收条件 ' + input.acceptance,
            ...w.jobs.map(
              (j) =>
                roleNames[j.role] +
                ' · ' +
                jobNames[j.status] +
                '\n' +
                (j.result?.summary.slice(0, 1600) || '') +
                '\n' +
                (j.result?.evidence.join('\n').slice(0, 620) || ''),
            ),
            w.approved && '人工验收 ' + w.approved,
          ]
            .filter(Boolean)
            .join('\n\n')}
        />
        {w.baseline && (
          <button
            disabled={scan.busy}
            onClick={() =>
              scan.run(async () => {
                await api('task-files', { project: props.board.project.id, id: w.id }, {});
                props.refresh();
              })
            }
          >
            <FileDiff />
            {scan.busy ? '正在核对…' : '核对实际改动'}
          </button>
        )}
        {w.mode === 'external' &&
          w.state === 'ready' &&
          props.studio.host.connected &&
          (!props.board.project.demo || input.strategy === 'ask') && (
            <button className="primary" onClick={() => ask('dispatch')}>
              <Send />
              派发到 DSH
            </button>
          )}
        {!terminal && (
          <button onClick={() => ask('comment')}>
            <MessageSquare />
            补充决定
          </button>
        )}
        {(w.state === 'review' || canRework) && (
          <button onClick={() => ask('rework')}>
            <RotateCcw />
            退回修改
          </button>
        )}
        {w.state === 'review' && (
          <button className="primary" onClick={() => ask('accept')}>
            <CheckCheck />
            验收任务
          </button>
        )}
        {w.state !== 'review' && !terminal && (
          <button className="text-subtle" onClick={() => ask('stop')}>
            <Square />
            停止任务
          </button>
        )}
        {w.approved && (
          <div className="verify-signal passed">
            <BadgeCheck />
            {w.approved}
          </div>
        )}
      </div>
      <FormError error={scan.error} />
      {w.lastCheck && (
        <details className="actual-check" open>
          <summary>
            本地核对 · {w.lastCheck.count} 个文件有变化 · {when(w.lastCheck.at, true)}
          </summary>
          <p className="helper">
            对比任务创建时与本次扫描的源码指纹。包括同期人工改动。移出索引可能表示删除、重命名或暂时无法读取。
          </p>
          {w.lastCheck.warnings.map((warning) => (
            <p className="warm-note" key={warning}>
              {warning}
            </p>
          ))}
          {w.lastCheck.rows.map((row) => (
            <button
              key={row.file}
              disabled={row.status === '移出索引'}
              onClick={() => props.architecture(row.file)}
            >
              <span>{row.status}</span>
              <code>{row.file}</code>
              <small>{row.inScope ? '原有范围' : '范围之外'}</small>
            </button>
          ))}
        </details>
      )}
      <div className="subhead">
        <h3>
          <Workflow />
          协作分工
        </h3>
        <small>
          {w.jobs.filter((j) => j.status === 'done').length} / {w.jobs.length} 已交付
        </small>
      </div>
      <div className="agent-flow">
        {input.strategy === 'team' ? (
          <>
            {group(['diagnose', 'impact'])}
            <ArrowRight />
            {group(['implement'])}
            <ArrowRight />
            {group(['review', 'test'])}
          </>
        ) : input.strategy === 'fix' ? (
          <>
            {group(['implement'])}
            <ArrowRight />
            {group(['test'])}
          </>
        ) : (
          group(['guide'])
        )}
      </div>
      <section className="job-body">
        <div className="line-title">
          <h3>
            <Bot />
            {roleNames[active.role]}
          </h3>
          <span className="spacer" />
          <small>{active.owner || jobNames[active.status]}</small>
        </div>
        <p>{duties[active.role]}</p>
        {active.needs.length > 0 && (
          <div className="depends">
            <span>依赖</span>
            {active.needs.map((r) => (
              <button className="link" key={r} onClick={() => set(r)}>
                {roleNames[r]} · {jobNames[by(r).status]}
              </button>
            ))}
          </div>
        )}
        {active.sessionId && (
          <div className="line-title job-session">
            <code className="session-ref">DSH 会话 {active.sessionId.slice(0, 12)}</code>
            {native.on && (
              <button className="link" onClick={() => native.open(active.sessionId)}>
                查看角色对话 <ChevronRight />
              </button>
            )}
          </div>
        )}
        {active.progress && <p className="pending-text">{active.progress}</p>}
        {active.result && (
          <div className={'delivery-result ' + active.result.outcome}>
            <b>{jobNames[active.status]}</b>
            <p>{active.result.summary}</p>
            {active.result.files.length > 0 && <small>涉及文件 · {active.result.files.join('、')}</small>}
            {active.result.evidence.length > 0 && <pre>{active.result.evidence.join('\n')}</pre>}
            {active.result.question && <p className="warm-note">{active.result.question}</p>}
          </div>
        )}
        <div className="buttons">
          <button className="text-subtle" onClick={() => visible(!preview)}>
            {preview ? '收起' : '查看'}指令 · {agentRules.length} 条约定
          </button>
          <span className="spacer" />
          {active.status === 'running' && w.mode === 'external' && (
            <button onClick={() => ask('submit')}>
              <Send />
              回填交付
            </button>
          )}
          {active.status === 'ready' && w.mode === 'external' && (
            <button className="primary" onClick={() => ask('claim')}>
              <ClipboardCopy />
              领取并复制
            </button>
          )}
          {['blocked', 'failed', 'stopped'].includes(active.status) && (
            <button className="primary" onClick={() => ask('retry')}>
              <RefreshCw />
              重试分工
            </button>
          )}
        </div>
        {preview && (
          <div className="assignment-preview">
            <pre>{prompt.data?.prompt || prompt.error || '准备中…'}</pre>
            <button onClick={() => prompt.data && copy(prompt.data.prompt, props.toast)}>
              <Copy />
              复制当前指令
            </button>
          </div>
        )}
      </section>
      <div className="subhead">
        <h3>
          <Clock3 />
          交接记录
        </h3>
      </div>
      {props.studio.peerMessages && !terminal && w.state !== 'review' && (
        <div className="handoff-form">
          <div className="line-title">
            <MessagesSquare />
            <b>给协作者留言</b>
            <span className="spacer" />
            <select aria-label="留言给" value={to} onChange={(e) => target(e.target.value)}>
              <option value="all">全部角色</option>
              {w.jobs.map((j) => (
                <option key={j.role} value={j.role}>
                  {roleNames[j.role]}
                </option>
              ))}
            </select>
          </div>
          <textarea
            placeholder="补充线索或提出问题，例如，请测试同时点击两次支付。"
            value={note}
            aria-label="协作留言"
            onChange={(e) => type(e.target.value)}
            maxLength={750}
          />
          <div className="line-title">
            <small>DSH 在下一步读取。外部 Agent 可用任务工具查看。</small>
            <span className="spacer" />
            <button
              disabled={post.busy || !note.trim()}
              onClick={() =>
                post.run(async () => {
                  await api(
                    'team',
                    { id: w.id, project: props.board.project.id },
                    { action: 'message', to, summary: note },
                  );
                  type('');
                  props.refresh();
                  props.toast('留言已保存到协作记录');
                })
              }
            >
              <Send />
              留言
            </button>
          </div>
          <FormError error={post.error} />
        </div>
      )}
      <div className="history-list">
        {[...w.history].reverse().map((h, i) => (
          <div key={i} className={'activity ' + (h.kind === 'human' ? 'comment' : '')}>
            <i />
            <div>
              <small>
                {when(h.at, true)} ·{' '}
                {h.role ? roleNames[h.role] : h.kind === 'human' || h.kind === 'message' ? '你' : '任务'}
                {h.kind === 'message' && ' → ' + (h.recipient ? roleNames[h.recipient] : '全部角色')}
              </small>
              <p>{h.text}</p>
            </div>
          </div>
        ))}
      </div>
      {action && <WorkAction {...props} action={action} w={w} j={active} close={() => ask(undefined)} />}
    </div>
  );
}
export function WorkRoom(props: ProjectTools & { id: string }) {
  const { studio, work, compose, board } = props;
  const id = props.id || studio.work[0]?.id || '';
  const { data, error } = useLoad<Work>(id ? 'task' : '', board.project.id, board.revision, { id });
  const [list, mobileList] = useState(false);
  useEffect(() => {
    mobileList(false);
  }, [id]);
  return (
    <section className={'work-room' + (list ? ' mobile-list' : '')}>
      <div className="work-list">
        <div className="line-title">
          <h3>
            项目任务 <small>{studio.work.length}</small>
          </h3>
          <span className="spacer" />
          <button className="icon" onClick={() => compose()} aria-label="新增 AI 任务">
            <Plus />
          </button>
        </div>
        {studio.work.map((w) => (
          <button
            key={w.id}
            className="task-select"
            aria-current={id === w.id}
            onClick={() => {
              work(w.id);
              mobileList(false);
            }}
          >
            <div className="line-title">
              <code>{w.id}</code>
              <span className={'work-state ' + w.state}>{workNames[w.state]}</span>
            </div>
            <strong>{w.title}</strong>
            <small>
              {workflowNames[w.strategy]} · {w.done}/{w.total} · {age(w.updated)}
            </small>
          </button>
        ))}
        {!studio.work.length && <p className="helper">暂无协作任务</p>}
      </div>
      <div className="scroll-page work-details" key={id}>
        <button className="link work-back" onClick={() => mobileList(true)}>
          <ArrowLeft />
          全部任务
        </button>
        {data && data.id === id ? (
          <Task {...props} w={data} />
        ) : error ? (
          <div className="error-text">{error}</div>
        ) : id ? (
          <div className="boot">正在读取协作记录…</div>
        ) : (
          <div className="blank-main">
            <div className="orbit">
              <Users />
            </div>
            <h2>把目标拆成可以交接的分工</h2>
            <p>
              在这里查看各个 Agent 的任务、依赖和证据。没有模型连接时，也可以把每个角色的指令复制到你常用的 AI。
            </p>
            <button className="primary" onClick={() => compose({ strategy: 'team' })}>
              <Plus />
              建立协作任务
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
