import { useEffect, useMemo, useState } from 'react';
import type { Library } from '../shared/discovery';
import { useDsh } from './native';
import {
  ArrowRight,
  Check,
  ClipboardCopy,
  Code2,
  FileCode2,
  FolderTree,
  MessageSquareText,
  Paperclip,
  Plus,
  Search,
  Send,
  Sparkles,
  Users,
  X,
  Zap,
} from 'lucide-react';
import { type Board, type SearchHit } from '../shared/model';
import {
  type Studio,
  type Packet,
  type RequestSpec,
  type Strategy,
  type Work,
  roleNames,
  planFor,
  delivery,
} from '../shared/work';
import { api, copy, fileName, FormError, Modal, Priority, readable, useAction, type Feedback } from './common';
export interface Starter {
  origin?: RequestSpec['origin'];
  discussion?: string;
  goal?: string;
  tickets?: string[];
  files?: string[];
  acceptance?: string;
  strategy?: Strategy;
  constraints?: string;
}
export interface ProjectTools {
  board: Board;
  studio: Studio;
  toast: Feedback;
  compose: (v?: Starter) => void;
  work: (id?: string) => void;
  issue: (id: string) => void;
  architecture: (file?: string) => void;
  agentRules: () => void;
  refresh: () => void;
  connect: () => void;
  mcp: () => void;
}
export const presets = [
  ['ask', '只读分析', '先看懂项目、确认原因和边界。', MessageSquareText],
  ['fix', '修复并验证', '一个实现者，交给独立会话复测。', Code2],
  ['team', '多 Agent 协作', '并行排查，再实现、审查和测试。', Users],
] as const;
export function ModeSelect({
  value,
  change,
  compact = false,
}: {
  value: Strategy;
  change: (s: Strategy) => void;
  compact?: boolean;
}) {
  return (
    <div className={'mode-picks' + (compact ? ' mini' : '')}>
      {presets.map(([key, label, desc, Icon]) => (
        <button key={key} type="button" aria-pressed={value === key} onClick={() => change(key)} title={desc}>
          <span>
            <Icon />
            {label}
          </span>
          {!compact && <small>{desc}</small>}
        </button>
      ))}
    </div>
  );
}
export function useLoad<T>(key: string, project: string, rev: number, query: Record<string, string> = {}) {
  const [data, set] = useState<T>(),
    [error, fail] = useState('');
  const [scope, stamp] = useState(project);
  const params = JSON.stringify(query);
  useEffect(() => {
    if (!project || !key) return;
    const ctrl = new AbortController();
    void api<T>(key, { project, ...JSON.parse(params) }, undefined, ctrl.signal)
      .then((v) => {
        if (!ctrl.signal.aborted) {
          stamp(project);
          set(v);
          fail('');
        }
      })
      .catch((e) => {
        if (!ctrl.signal.aborted) fail(readable(e));
      });
    return () => ctrl.abort();
  }, [key, project, rev, params]);
  return { data: scope === project ? data : undefined, error };
}
export function usePrepared(project: string, input: RequestSpec, revision: number) {
  const [value, put] = useState<Packet>(),
    [error, fail] = useState('');
  const key = JSON.stringify(input);
  useEffect(() => {
    const abort = new AbortController();
    if (!input.goal.trim()) {
      put(undefined);
      return;
    }
    const timer = setTimeout(() => {
      void api<Packet>('prepare', { project }, input, abort.signal)
        .then((v) => {
          if (!abort.signal.aborted) {
            put(v);
            fail('');
          }
        })
        .catch((e) => {
          if (!abort.signal.aborted) {
            put(undefined);
            fail(readable(e));
          }
        });
    }, 180);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [project, key, revision]);
  const stale =
    !value ||
    (Object.keys(input) as (keyof RequestSpec)[]).some(
      (k) => JSON.stringify(value.input[k]) !== JSON.stringify(input[k]),
    );
  return { value, stale, error };
}
function initial(seed: Starter): RequestSpec {
  return {
    origin: seed.origin,
    discussion: seed.discussion,
    goal: seed.goal || '',
    strategy: seed.strategy || 'ask',
    acceptance: seed.acceptance || '',
    constraints: seed.constraints || '',
    files: seed.files || [],
    tickets: seed.tickets || [],
    skipRules: [],
    excludeFiles: [],
    autoFind: true,
    snippets: false,
    references: [],
  };
}
function toggle(xs: string[], key: string, limit = 50) {
  return xs.includes(key) ? xs.filter((x) => x !== key) : [...xs, key].slice(0, limit);
}
export function Compose({
  board,
  studio,
  toast,
  work,
  refresh,
  close,
  seed,
}: ProjectTools & { close: () => void; seed: Starter }) {
  const project = board.project.id;
  const native = useDsh();
  const [input, adjust] = useState<RequestSpec>(() =>
    initial({
      ...seed,
      origin:
        seed.origin ||
        (native.current ? { session: native.current.session, title: native.current.title } : undefined),
    }),
  );
  const [files, search] = useState(''),
    [ticket, filter] = useState('');
  const [selecting, select] = useState<'file' | 'issue' | 'reference'>();
  const { data: library } = useLoad<Library>('library', project, board.revision);
  const memories = [
    ...(library?.requirements || []).filter((r) => r.confirmed === r.version),
    ...studio.work.filter((w) => w.state === 'accepted'),
  ];
  const [review, show] = useState(false),
    [role, highlight] = useState(0);
  const [consent, confirm] = useState(false);
  const update = (v: Partial<RequestSpec>) => {
    adjust((prev) => ({ ...prev, ...v }));
    confirm(false);
  };
  const cleaned = useMemo(
    () => ({
      ...input,
      goal: input.goal.trim(),
      acceptance: input.acceptance.trim(),
      constraints: input.constraints.trim(),
      discussion: input.discussion?.trim() || undefined,
    }),
    [input],
  );
  const { value: packet, stale, error: loadError } = usePrepared(project, cleaned, board.revision);
  useEffect(() => {
    confirm(false);
  }, [packet?.digest]);
  const { data: hits } = useLoad<SearchHit[]>(files.trim() ? 'lookup' : '', project, 0, { q: files });
  const { busy, error, run } = useAction();
  const available = studio.host.connected && (!board.project.demo || input.strategy === 'ask');
  const selected = packet?.paths.filter((p) => p.selected) ?? [];
  const choices = board.entries
    .filter((e) => [e.id, e.title, e.message, e.file].join(' ').toLowerCase().includes(ticket.toLowerCase()))
    .slice(0, 24);
  const agents = planFor(input.strategy);
  const job = agents[role] || agents[0]!;
  const visiblePrompt = packet ? delivery(packet, job.role) : '';
  const submit = (mode: 'external' | 'dsh') =>
    run(async () => {
      if (!packet || stale) throw Error('请等待上下文准备完成');
      const task = await api<Work>(
        'tasks',
        { project },
        { input: cleaned, mode, digest: packet.digest, confirm: consent },
      ).catch((reason) => {
        confirm(false);
        refresh();
        throw reason;
      });
      close();
      work(task.id);
      toast(mode === 'external' ? '已建立协作任务，等待分工领取' : '已建立任务，正在向宿主派发');
    });
  const addFile = (v: string) => {
    update({
      files: toggle(input.files, v, 16),
      excludeFiles: input.excludeFiles.filter((f) => f !== v.split(':')[0]),
    });
    search('');
    select(undefined);
  };
  const tickets = board.entries.filter((e) => input.tickets.includes(e.id));
  return (
    <Modal title={'交给 AI · ' + board.project.title} close={close} variant="compose-dialog" busy={busy}>
      <div className="compose-grid">
        <section className="intent">
          {input.origin && (
            <div className="ds-attachment">
              <MessageSquareText />
              <span title={input.origin.title}>来源 · {input.origin.title}</span>
              <button
                aria-label="移除会话关联"
                className="icon tiny"
                onClick={() => update({ origin: undefined, discussion: undefined })}
              >
                <X />
              </button>
            </div>
          )}
          <label>
            你想解决什么？
            <textarea
              data-focus
              maxLength={2200}
              value={input.goal}
              onChange={(e) => update({ goal: e.target.value })}
              placeholder="例如，结算页偶尔不能支付。请先查明原因，再给出影响最小的修复方案。"
            />
          </label>
          {input.discussion !== undefined && (
            <label>
              选中的讨论 · 可编辑，最多 6500 字
              <textarea
                className="short"
                data-testid="selected-discussion"
                aria-label="已选讨论"
                value={input.discussion}
                maxLength={6500}
                onChange={(e) => update({ discussion: e.target.value })}
              />
            </label>
          )}
          <div className="attachments">
            {tickets.map((e) => (
              <button
                key={e.id}
                onClick={() => update({ tickets: toggle(input.tickets, e.id, 8) })}
                title={e.title}
              >
                <Paperclip />
                {e.id}
                <X />
              </button>
            ))}
            {input.files.map((f) => (
              <button key={f} title={f} onClick={() => addFile(f)}>
                <FileCode2 />
                {fileName(f)}
                <X />
              </button>
            ))}
            <button onClick={() => select(selecting === 'issue' ? undefined : 'issue')}>
              <Plus />
              关联问题
            </button>
            <button onClick={() => select(selecting === 'file' ? undefined : 'file')}>
              <Plus />
              指定代码
            </button>
            {input.references.map((id) => (
              <button
                key={id}
                title="取消引用"
                onClick={() => update({ references: toggle(input.references, id, 6) })}
              >
                {id}
                <X />
              </button>
            ))}
            <button
              onClick={() => {
                filter('');
                select(selecting === 'reference' ? undefined : 'reference');
              }}
            >
              <Plus />
              引用已确认记录
            </button>
          </div>
          {selecting === 'reference' && (
            <div className="attach-picker">
              <div className="line-title">
                <small>仅列出已确认需求和已验收任务</small>
                <span className="spacer" />
                <button className="icon" aria-label="收起记录" onClick={() => select(undefined)}>
                  <X />
                </button>
              </div>
              <div>
                {memories.length ? (
                  memories.map((m) => (
                    <button
                      key={m.id}
                      aria-pressed={input.references.includes(m.id)}
                      onClick={() => update({ references: toggle(input.references, m.id, 6) })}
                    >
                      <code>{m.id}</code>
                      <span>{m.title}</span>
                      {input.references.includes(m.id) && <Check />}
                    </button>
                  ))
                ) : (
                  <small>这个项目还没有已确认的记录。</small>
                )}
              </div>
            </div>
          )}
          {selecting && selecting !== 'reference' && (
            <div className="attach-picker">
              <div className="query">
                <Search />
                <input
                  aria-label="查找要附加的上下文"
                  autoFocus
                  value={selecting === 'file' ? files : ticket}
                  onChange={(e) => (selecting === 'file' ? search(e.target.value) : filter(e.target.value))}
                  placeholder={selecting === 'file' ? '函数、接口或文件:行号' : '搜索问题、标记或错误…'}
                />
                <button className="icon" aria-label="收起候选" onClick={() => select(undefined)}>
                  <X />
                </button>
              </div>
              <div>
                {selecting === 'issue'
                  ? choices.map((e) => (
                      <button
                        key={e.id}
                        aria-pressed={input.tickets.includes(e.id)}
                        onClick={() => update({ tickets: toggle(input.tickets, e.id, 8) })}
                      >
                        <Priority level={e.level} />
                        <code>{e.id}</code>
                        <span>{e.title}</span>
                        {input.tickets.includes(e.id) && <Check />}
                      </button>
                    ))
                  : files.trim() &&
                    hits?.map((h) => (
                      <button key={h.file + h.line} onClick={() => addFile(h.file + ':' + h.line)}>
                        <small>{h.via}</small>
                        <span>
                          {h.file}:{h.line}
                        </span>
                      </button>
                    ))}
                {selecting === 'issue' && !choices.length && <small>没有匹配的问题</small>}
                {selecting === 'file' && !!files.trim() && !hits?.length && (
                  <small>输入项目中实际存在的路径或符号</small>
                )}
              </div>
            </div>
          )}
          <label>
            做到什么程度算完成？
            <textarea
              className="short"
              maxLength={1200}
              value={input.acceptance}
              onChange={(e) => update({ acceptance: e.target.value })}
              placeholder="要看到的行为、不能破坏的场景、需要通过的测试…"
            />
          </label>
          <label>
            限制条件（可选）
            <input
              maxLength={1000}
              value={input.constraints}
              onChange={(e) => update({ constraints: e.target.value })}
              placeholder="例如，保持接口格式，不引入新依赖"
            />
          </label>
          <div>
            <h3>协作方式</h3>
            <ModeSelect
              value={input.strategy}
              change={(strategy) => {
                update({ strategy });
                highlight(0);
              }}
            />
          </div>
          <div className="arrangement" aria-label="任务依赖">
            {input.strategy === 'team' ? (
              <>
                <div>
                  <b>复现与定位</b>
                  <b>架构与影响</b>
                </div>
                <ArrowRight />
                <b>修复实现</b>
                <ArrowRight />
                <div>
                  <b>独立审查</b>
                  <b>回归验证</b>
                </div>
              </>
            ) : input.strategy === 'fix' ? (
              <>
                <b>修复实现</b>
                <ArrowRight />
                <b>回归验证</b>
              </>
            ) : (
              <>
                <b>方案顾问</b>
                <ArrowRight />
                <span>给出依据和行动建议，不修改文件</span>
              </>
            )}
          </div>
        </section>
        <section className="packet">
          <div className="packet-head">
            <h3>
              <Sparkles />
              交给 AI 的上下文
            </h3>
            <button className="link" onClick={() => show(!review)}>
              {review ? '调整范围' : '预览指令'}
              <ArrowRight />
            </button>
          </div>
          {!packet ? (
            <div className="packet-empty">
              <FolderTree />
              <p>
                {input.goal.trim()
                  ? '正在检索源码、依赖和约定…'
                  : '写下目标后，这里会列出相关源码、影响范围和匹配的项目规则。'}
              </p>
            </div>
          ) : review ? (
            <div className="preview-delivery">
              <select aria-label="预览角色" value={role} onChange={(e) => highlight(Number(e.target.value))}>
                {agents.map((j, i) => (
                  <option value={i} key={j.role}>
                    {roleNames[j.role]}
                  </option>
                ))}
              </select>
              <pre>{visiblePrompt}</pre>
              <small>派发时还会附上分工编号、上游实际交付和结论格式要求。</small>
              <button
                className="subtle"
                onClick={() => void copy(visiblePrompt, toast, '已复制该角色的任务内容')}
              >
                <ClipboardCopy />
                复制本角色指令
              </button>
            </div>
          ) : (
            <>
              <div className="packet-meta">
                {tickets.length} 个问题 · {selected.length} 个文件 · {packet.related.length} 条关系 ·{' '}
                {packet.body.length} 字
              </div>
              {packet.references.length > 0 && (
                <div className="packet-block">
                  <h4>已确认的项目记录</h4>
                  {packet.references.map((r) => (
                    <small key={r.id}>
                      {r.id} · {r.title}
                    </small>
                  ))}
                </div>
              )}
              {tickets.length > 0 && (
                <div className="packet-block">
                  <h4>关联现场</h4>
                  {tickets.map((e) => (
                    <div key={e.id} className="mini-issue">
                      <Priority level={e.level} />
                      <span>{e.title}</span>
                    </div>
                  ))}
                </div>
              )}
              <div className="packet-block">
                <h4>
                  源码范围
                  <span className="spacer" />
                  <label className="tick">
                    <input
                      type="checkbox"
                      checked={input.autoFind}
                      onChange={(e) => update({ autoFind: e.target.checked })}
                    />
                    自动找上下游
                  </label>
                </h4>
                <div className="file-choices">
                  {packet.paths.map((p) => (
                    <label key={p.file} title={p.file}>
                      <input
                        type="checkbox"
                        checked={p.selected}
                        onChange={() => update({ excludeFiles: toggle(input.excludeFiles, p.file) })}
                      />
                      <code>
                        {p.file}:{p.line}
                      </code>
                      <small>{p.via}</small>
                    </label>
                  ))}
                  {!packet.paths.length && <small>没有自动匹配项，可手动指定代码。</small>}
                </div>
                <label className="tick">
                  <input
                    type="checkbox"
                    checked={input.snippets}
                    onChange={(e) => update({ snippets: e.target.checked })}
                  />
                  附加最多 4 处代码摘录
                </label>
              </div>
              <div className="packet-block">
                <h4>
                  <Zap />
                  匹配的 Agent 规则
                </h4>
                {packet.rules.map((r) => (
                  <label key={r.id} className="rule-choice">
                    <input
                      type="checkbox"
                      checked={!input.skipRules.includes(r.id)}
                      onChange={() => update({ skipRules: toggle(input.skipRules, r.id, 120) })}
                    />
                    <span>
                      <b>{r.title}</b>
                      <small>{r.body}</small>
                    </span>
                  </label>
                ))}
                {!packet.rules.length && (
                  <small>暂无匹配约定。可在「Agent 规则」中按角色、文件路径或关键词设置。</small>
                )}
              </div>
              {packet.warnings.map((w) => (
                <p className="warm-note" key={w}>
                  {w}
                </p>
              ))}
            </>
          )}
          <FormError error={loadError} />
        </section>
      </div>
      <footer className="compose-footer">
        <div className="channel-note">
          {available ? (
            <label className="tick">
              <input type="checkbox" checked={consent} onChange={(e) => confirm(e.target.checked)} />
              <span>
                允许向 DSH 派发 {agents.length} 个会话 · {studio.host.model}
                {input.strategy !== 'ask' ? '，含项目写入和测试' : ''}。各角色共享项目，分工由指令约束。
              </span>
            </label>
          ) : (
            <span>
              {board.project.demo && input.strategy !== 'ask'
                ? '演练项目支持外部协作，直接修改请接入真实项目。'
                : studio.host.reason}
            </span>
          )}
          <FormError error={error} />
        </div>
        <div className="buttons">
          {native.on && (
            <button
              disabled={!packet || stale || busy}
              onClick={() =>
                native.show({
                  title: input.goal.slice(0, 90),
                  text: visiblePrompt,
                  source: '上下文预览 · ' + roleNames[job.role],
                  target: input.origin?.session,
                })
              }
            >
              <MessageSquareText />
              交给已有会话
            </button>
          )}
          <button
            type="button"
            disabled={!packet || stale || busy}
            onClick={() => void copy(visiblePrompt, toast, '已复制任务和适用规则')}
          >
            <ClipboardCopy />
            复制给 AI
          </button>
          <button
            className={available ? '' : 'primary'}
            disabled={!packet || stale || busy}
            onClick={() => submit('external')}
          >
            <Users />
            创建协作任务
          </button>
          {available && (
            <button
              className="primary"
              disabled={!packet || stale || !consent || busy}
              onClick={() => submit('dsh')}
            >
              <Send />
              派发到 DSH
            </button>
          )}
        </div>
      </footer>
    </Modal>
  );
}
