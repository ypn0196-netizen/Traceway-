import { useState, useEffect, useRef } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Archive,
  ArchiveRestore,
  BookOpen,
  Bot,
  Check,
  CheckCheck,
  Copy,
  Download,
  FilePlus2,
  GitBranch,
  History,
  ListChecks,
  MessageCircle,
  MessageSquareText,
  MessagesSquare,
  NotebookPen,
  Pencil,
  Pin,
  PinOff,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Send,
  Sparkles,
  Star,
  Trash2,
  WandSparkles,
  X,
} from 'lucide-react';
import {
  fields,
  exportSpec,
  plainWords,
  type Library,
  type Requirement,
  type SpecContent,
  type Thread,
  type ThreadHeading,
  type Turn,
} from '../shared/discovery';
import { useLoad, type ProjectTools } from './ai-compose';
import { age, api, copy, download, FormError, Modal, useAction, when } from './common';
import './library.css';
import { ToDsh, useDsh } from './native';
import type { AnswerKey } from '../shared/discovery';
import { reviewHtml } from '../shared/share';
import { lineDiff } from '../shared/utilities';
export interface Documents extends ProjectTools {
  library: Library;
  record: string;
  viewThread: (id: string) => void;
  viewDoc: (id: string) => void;
}
export function NewDocument({ close, seed = '', ...props }: Documents & { close: () => void; seed?: string }) {
  const [idea, type] = useState(seed);
  const { busy, error, run } = useAction();
  return (
    <Modal title="开始讨论需求" busy={busy} close={close}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void run(async () => {
            const doc = await api<Requirement>(
              'requirements',
              { project: props.board.project.id },
              { title: idea.slice(0, 86), idea },
            );
            close();
            props.refresh();
            props.viewDoc(doc.id);
          });
        }}
      >
        <label>
          先用一句话描述你的想法
          <textarea
            data-focus
            required
            maxLength={1600}
            placeholder="例如，客户想知道订单卡在哪一步，也希望能收到进展通知。"
            value={idea}
            onChange={(e) => type(e.target.value)}
          />
        </label>
        <p className="helper">
          可以先用本地引导梳理，也可以在 DSH 版中让 AI 追问。每一次文档变更都会保留上一个版本。
        </p>
        <FormError error={error} />
        <div className="buttons">
          <button className="primary" disabled={busy || !idea.trim()}>
            进入需求工坊
            <ArrowRight />
          </button>
        </div>
      </form>
    </Modal>
  );
}
function Messages({
  turns,
  selected,
  choose,
}: {
  turns: Turn[];
  selected?: string[];
  choose?: (id: string) => void;
}) {
  return (
    <div className="messages">
      {turns.map((t) => (
        <div className={'message-item ' + t.who + (selected?.includes(t.id) ? ' picked' : '')} key={t.id}>
          <div className="line-title">
            {t.who === 'user' ? <MessageCircle /> : t.who === 'guide' ? <ListChecks /> : <Bot />}
            <b>{t.who === 'user' ? '用户' : t.who === 'guide' ? '本地引导' : '助手'}</b>
            <small>{when(t.at, true)}</small>
            {choose && (
              <label className="tick">
                <input
                  aria-label={'选择消息 ' + t.id}
                  type="checkbox"
                  checked={selected?.includes(t.id) ?? false}
                  onChange={() => choose(t.id)}
                />
                选入需求
              </label>
            )}
          </div>
          <p>{t.body}</p>
        </div>
      ))}
    </div>
  );
}
function ImportChat({ props, close }: { props: Documents; close: () => void }) {
  const { busy, error, run } = useAction();
  return (
    <Modal title="导入讨论" close={close} busy={busy}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const values = Object.fromEntries(new FormData(e.currentTarget));
          void run(async () => {
            const t = await api<Thread>(
              'conversations',
              { project: props.board.project.id },
              { action: 'import', ...values },
            );
            close();
            props.refresh();
            props.viewThread(t.id);
          });
        }}
      >
        <div className="field-grid">
          <label>
            标题（可选）
            <input name="title" placeholder="默认使用首条消息" maxLength={85} />
          </label>
          <label>
            分组（可选）
            <input name="group" placeholder="例如，订单改版" maxLength={38} />
          </label>
        </div>
        <label>
          公开聊天或会议记录
          <textarea
            name="text"
            data-focus
            className="transcript"
            required
            maxLength={36000}
            placeholder={
              '用户：支付失败后表单总是被清空。\n助手：建议保留输入并提示重试。\n用户：验收：重试成功且不重复扣款。'
            }
          />
        </label>
        <p className="helper">
          按「用户：」「助手：」或 User / AI 分段。未标明说话人时整段作为一条消息。仅保存在当前本地项目。
        </p>
        <FormError error={error} />
        <div className="buttons">
          <button className="primary" disabled={busy}>
            导入会话
          </button>
        </div>
      </form>
    </Modal>
  );
}
function Organize({ props, ids, close }: { props: Documents; ids: string[]; close: () => void }) {
  const current = ids.length === 1 ? props.library.threads.find((t) => t.id === ids[0]) : undefined;
  const { busy, error, run } = useAction();
  return (
    <Modal title={current ? '整理会话' : '批量整理 ' + ids.length + ' 个会话'} close={close} busy={busy}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const values = Object.fromEntries(new FormData(e.currentTarget));
          const data = { ...values, ...(current ? { tags: String(values.tags || '').split(/[,，]/) } : {}) };
          void run(async () => {
            await api(
              'conversations',
              { project: props.board.project.id },
              { action: 'organize', ids, ...data },
            );
            close();
            props.refresh();
            props.toast('已更新本地会话整理信息');
          });
        }}
      >
        {current && (
          <label>
            显示名称
            <input required maxLength={85} defaultValue={current.title} name="title" />
          </label>
        )}
        <label>
          分组
          <input
            name="group"
            defaultValue={current?.group}
            list="groups"
            maxLength={38}
            placeholder="输入新分组或选择已有分组，留空即移出"
          />
          <datalist id="groups">
            {props.library.groups.map((g) => (
              <option value={g} key={g} />
            ))}
          </datalist>
        </label>
        {current && (
          <>
            <label>
              标签（逗号分隔）
              <input defaultValue={current.tags.join('，')} name="tags" />
            </label>
            <label>
              结论与下一步
              <textarea maxLength={1600} defaultValue={current.memo} name="memo" />
            </label>
          </>
        )}
        <p className="helper">名称、分组、标签和归档只在寻迹中生效，DSH 原始会话不会被改写。</p>
        <FormError error={error} />
        <div className="buttons">
          <button disabled={busy} className="primary">
            保存整理
          </button>
        </div>
      </form>
    </Modal>
  );
}
function Heading({
  item,
  active,
  open,
  check,
  selected,
}: {
  item: ThreadHeading;
  active: boolean;
  open: () => void;
  check: () => void;
  selected: boolean;
}) {
  return (
    <div className={'thread-row' + (active ? ' current' : '')}>
      <input type="checkbox" aria-label={'勾选 ' + item.title} checked={selected} onChange={check} />
      <button onClick={open}>
        <strong>
          {item.starred && <Star />}
          {item.title}
        </strong>
        <small>
          {item.group || '未分组'} · {item.source === 'dsh' ? 'DSH' : '导入'} · {age(item.updated)}
        </small>
        {item.tags.length > 0 && <span className="thread-tags">{item.tags.join(' · ')}</span>}
      </button>
    </div>
  );
}
const flip = (items: string[], key: string) =>
  items.includes(key) ? items.filter((x) => x !== key) : [...items, key];
export function Conversations(props: Documents) {
  const native = useDsh();
  const { board, library, record, viewThread, viewDoc, refresh, toast } = props;
  const project = board.project.id;
  const [picking, select] = useState<string[]>([]),
    [messages, mark] = useState<string[]>([]),
    [query, search] = useState(''),
    [filter, group] = useState('*');
  const [importing, upload] = useState(false),
    [organize, edit] = useState<string[]>([]),
    [list, showList] = useState(!record);
  const [fullText, find] = useState(''),
    [showAll, open] = useState(false);
  const { busy, error, run } = useAction();
  useEffect(() => {
    const timer = setTimeout(() => find(query.trim()), 160);
    return () => clearTimeout(timer);
  }, [query]);
  useEffect(() => {
    if (record && library.threads.some((t) => t.id === record && t.archived)) group('archive');
  }, [record]);
  const hits = useLoad<string[]>(fullText ? 'search-chats' : '', project, board.revision, { q: fullText });
  const threads = library.threads.filter(
    (t) =>
      (filter === 'archive' ? t.archived : !t.archived) &&
      (filter === 'star' ? t.starred : filter.startsWith('g:') ? t.group === filter.slice(2) : true) &&
      (!fullText || hits.data?.includes(t.id)),
  );
  const id = threads.find((t) => t.id === record)?.id || threads[0]?.id || '';
  const { data, error: readError } = useLoad<Thread>(id ? 'thread' : '', project, board.revision, { id });
  const t = data?.id === id && !!id ? data : undefined;
  useEffect(() => {
    mark([]);
    open(false);
  }, [id]);
  useEffect(() => {
    if (record) showList(false);
  }, [record]);
  const send = (action: string, values: Record<string, unknown> = {}) =>
    run(async () => {
      const response = await api<{ count?: number }>('conversations', { project }, { action, id, ...values });
      refresh();
      toast(
        action === 'sync'
          ? '已核对 ' + response.count + ' 个项目会话标题'
          : action === 'read'
            ? '已同步公开消息'
            : '会话整理已保存',
      );
      if (action === 'organize') select([]);
    });
  const fromMessages = () =>
    run(async () => {
      if (!t) return;
      const sources = t.turns.filter((m) => messages.includes(m.id)).map((m) => ({ thread: t.id, turn: m.id }));
      const doc = await api<Requirement>('requirements', { project }, { title: t.title, sources });
      refresh();
      viewDoc(doc.id);
    });
  const choose = (id: string) => {
    viewThread(id);
    showList(false);
  };
  return (
    <section className={'library-room' + (list ? ' list-open' : '')}>
      <aside className="library-list">
        <div className="lib-tools">
          <div className="line-title">
            <h3>
              会话库 <small>{library.threads.length}</small>
            </h3>
            <span className="spacer" />
            <button onClick={() => upload(true)} className="primary">
              <Plus />
              导入讨论
            </button>
          </div>
          <div className="query">
            <Search />
            <input
              value={query}
              type="search"
              aria-label="搜索会话"
              onChange={(e) => search(e.target.value)}
              placeholder="标题、标签或公开消息…"
            />
          </div>
          <select
            value={filter}
            onChange={(e) => {
              group(e.target.value);
              select([]);
            }}
            aria-label="会话分组"
          >
            <option value="*">全部未归档</option>
            <option value="star">已置顶</option>
            <option value="archive">已归档</option>
            <option value="g:">未分组</option>
            {library.groups.map((g) => (
              <option key={g} value={'g:' + g}>
                {g}
              </option>
            ))}
          </select>
          {picking.length ? (
            <div className="lib-batch">
              <button onClick={() => edit(picking)}>移动 {picking.length} 个</button>
              <button
                disabled={busy}
                onClick={() => send('organize', { ids: picking, archived: filter !== 'archive' })}
              >
                {filter === 'archive' ? '恢复' : '归档'}
              </button>
              <button className="icon" aria-label="取消多选" onClick={() => select([])}>
                <X />
              </button>
            </div>
          ) : (
            <div className="lib-batch">
              <button
                disabled={!library.canSync || busy}
                onClick={() => send('sync')}
                title="只同步当前项目的 DSH 标题"
              >
                <RefreshCw />
                同步 DSH
              </button>
              <button
                disabled={!threads.some((t) => !t.group) || busy}
                onClick={() =>
                  send('organize', {
                    ids: threads
                      .filter((t) => !t.group)
                      .slice(0, 300)
                      .map((t) => t.id),
                    auto: true,
                  })
                }
              >
                <WandSparkles />
                自动分组
              </button>
            </div>
          )}
        </div>
        <div className="lib-scroll">
          {threads.map((item) => (
            <Heading
              key={item.id}
              item={item}
              active={id === item.id}
              open={() => choose(item.id)}
              selected={picking.includes(item.id)}
              check={() => select(flip(picking, item.id))}
            />
          ))}
          {!threads.length && (
            <div className="small-empty">
              <MessageSquareText />
              <p>
                {query || filter !== '*'
                  ? '此范围内没有匹配的会话。'
                  : '可以导入现有讨论，或通过 DSH 版同步当前项目会话。'}
              </p>
            </div>
          )}
        </div>
      </aside>
      <div className="scroll-page lib-detail" key={id}>
        <button className="link lib-back" onClick={() => showList(true)}>
          <ArrowLeft />
          会话库
        </button>
        <FormError error={error || readError} />
        {!t ? (
          <div className="blank-main">
            <div className="orbit">
              <MessageSquareText />
            </div>
            <h2>从零散讨论提取下一步</h2>
            <p>按项目整理会话，选中真正决定需求的几句话，再生成带来源的文档。</p>
            <button className="primary" onClick={() => upload(true)}>
              <Plus />
              导入一段讨论
            </button>
          </div>
        ) : (
          <div className="lib-sheet">
            <div className="line-title">
              <span className="work-state">{t.source === 'dsh' ? 'DSH' : '本地导入'}</span>
              <small>
                {t.group || '未分组'} · {t.turns.length} 条消息
              </small>
              <span className="spacer" />
              <button
                className="icon"
                title="置顶"
                aria-label={t.starred ? '取消置顶' : '置顶会话'}
                onClick={() => send('organize', { ids: [id], starred: !t.starred })}
              >
                {t.starred ? <PinOff /> : <Pin />}
              </button>
              <button
                className="icon"
                aria-label={t.archived ? '恢复会话' : '归档会话'}
                onClick={() => send('organize', { ids: [id], archived: !t.archived })}
              >
                {t.archived ? <ArchiveRestore /> : <Archive />}
              </button>
              <button onClick={() => edit([id])}>
                <Pencil />
                整理会话
              </button>
            </div>
            <h2>{t.title}</h2>
            <div className="memo">
              <div className="line-title">
                <h3>
                  <NotebookPen />
                  讨论摘要
                </h3>
                <span className="spacer" />
                <button className="text-subtle" disabled={!t.turns.length} onClick={() => send('summary')}>
                  重新提取
                </button>
              </div>
              <p>{t.memo || '暂未记录摘要，可从公开消息提取或手工整理。'}</p>
            </div>
            {t.source === 'dsh' && (
              <div className="history-notice">
                {native.on && t.session && (
                  <button onClick={() => native.open(t.session)}>
                    <MessagesSquare />
                    回到 DSH 会话
                  </button>
                )}
                <p>只按需读取用户消息和助手公开回复，每页最多 60 条。不会恢复或派发会话。</p>
                <button disabled={busy || !library.canSync} onClick={() => send('read')}>
                  <RefreshCw />
                  {t.lastSync ? '同步最新消息' : '读取最近消息'}
                </button>
                {t.more && (
                  <button disabled={busy} onClick={() => send('read', { older: true })}>
                    更早消息
                  </button>
                )}
              </div>
            )}
            {!!t.turns.length && (
              <>
                <div className="selection-bar">
                  <label className="tick">
                    <input
                      type="checkbox"
                      checked={showAll}
                      onChange={(e) => {
                        open(e.target.checked);
                        mark(
                          e.target.checked
                            ? t.turns
                                .filter((x) => x.who === 'user')
                                .slice(-20)
                                .map((m) => m.id)
                            : [],
                        );
                      }}
                    />
                    选择用户消息
                  </label>
                  <span className="spacer" />
                  <button
                    className="text-subtle"
                    disabled={!messages.length}
                    onClick={() =>
                      props.compose({
                        goal:
                          '请根据下面的讨论确认目标与影响范围，列出还有哪些问题要问清。\n' +
                          t.turns
                            .filter((m) => messages.includes(m.id))
                            .map((m) => m.body)
                            .join('\n')
                            .slice(0, 1800),
                      })
                    }
                  >
                    <Sparkles />
                    交给 AI
                  </button>
                  <button className="primary" disabled={busy || !messages.length} onClick={fromMessages}>
                    <FilePlus2 />
                    转为需求 {messages.length || ''}
                  </button>
                </div>
                <Messages
                  turns={t.turns}
                  selected={messages}
                  choose={(key) => {
                    if (messages.length >= 20 && !messages.includes(key)) {
                      toast('每份文档最多引用 20 条消息', 'error');
                      return;
                    }
                    mark(flip(messages, key));
                    open(false);
                  }}
                />
              </>
            )}
          </div>
        )}
      </div>
      {importing && <ImportChat props={props} close={() => upload(false)} />}
      {!!organize.length && (
        <Organize
          props={props}
          ids={organize}
          close={() => {
            edit([]);
            select([]);
          }}
        />
      )}
    </section>
  );
}

const labels: Record<keyof Omit<SpecContent, 'slices'>, string> = {
  title: '需求标题',
  plain: '一句话说明',
  people: '谁会用',
  pain: '现在的问题',
  result: '预期行为',
  checks: '如何验收',
  limits: '范围与限制',
  questions: '仍需确认',
};
function EditDoc({
  doc,
  save,
  close,
}: {
  doc: Requirement;
  save: (content: SpecContent) => Promise<void>;
  close: () => void;
}) {
  const [value, edit] = useState<SpecContent>(() => structuredClone(doc.content));
  const { busy, error, run } = useAction();
  const update = (id: number, key: 'title' | 'goal' | 'acceptance', next: string) =>
    edit((prev) => ({ ...prev, slices: prev.slices.map((s, i) => (i === id ? { ...s, [key]: next } : s)) }));
  return (
    <Modal title={'编辑 ' + doc.id + ' · v' + doc.version} close={close} busy={busy} variant="wide">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void run(async () => {
            await save(value);
            close();
          });
        }}
      >
        {(Object.keys(labels) as (keyof typeof labels)[]).map((k) => (
          <label key={k}>
            {labels[k]}
            {k === 'title' ? (
              <input
                name="title"
                value={value.title}
                required
                maxLength={100}
                onChange={(e) => edit({ ...value, title: e.target.value })}
              />
            ) : (
              <textarea
                className="short"
                required={['plain', 'result', 'checks'].includes(k)}
                name={k}
                value={value[k]}
                onChange={(e) => edit({ ...value, [k]: e.target.value })}
              />
            )}
          </label>
        ))}
        <div className="line-title">
          <h3>拆分任务</h3>
          <span className="spacer" />
          <button
            type="button"
            disabled={value.slices.length >= 16}
            onClick={() =>
              edit({
                ...value,
                slices: [...value.slices, { id: crypto.randomUUID(), goal: '', title: '', acceptance: '' }],
              })
            }
          >
            <Plus />
            新增分工
          </button>
        </div>
        {value.slices.map((s, i) => (
          <div className="edit-slice" key={s.id}>
            <div className="line-title">
              <b>任务 {i + 1}</b>
              <span className="spacer" />
              <button
                type="button"
                className="icon"
                aria-label={'移除任务 ' + (i + 1)}
                disabled={value.slices.length === 1}
                onClick={() => edit({ ...value, slices: value.slices.filter((x) => x.id !== s.id) })}
              >
                <Trash2 />
              </button>
            </div>
            <label>
              任务标题
              <input
                required
                maxLength={110}
                value={s.title}
                onChange={(e) => update(i, 'title', e.target.value)}
              />
            </label>
            <label>
              要交付什么
              <textarea
                className="short"
                required
                value={s.goal}
                onChange={(e) => update(i, 'goal', e.target.value)}
              />
            </label>
            <label>
              通过条件
              <textarea
                className="short"
                required
                value={s.acceptance}
                onChange={(e) => update(i, 'acceptance', e.target.value)}
              />
            </label>
          </div>
        ))}
        <FormError error={error} />
        <div className="buttons">
          <button disabled={busy} className="primary">
            <Save />
            保存新版本
          </button>
        </div>
      </form>
    </Modal>
  );
}
function Discussion({
  doc,
  act,
  busy,
  canChat,
}: {
  doc: Requirement;
  act: (v: Record<string, unknown>) => void;
  busy: boolean;
  canChat: boolean;
}) {
  const missing = fields.find(([k]) => !doc.answers[k]) || fields[2];
  const [key, pick] = useState<AnswerKey>(missing[0]),
    [value, type] = useState(''),
    [ai, mode] = useState(false);
  const [tip, expand] = useState(false);
  const current = fields.find((f) => f[0] === key)!;
  const container = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (container.current) container.current.scrollTop = container.current.scrollHeight;
  }, [doc.turns.length, doc.pending?.at]);
  useEffect(() => {
    if (!doc.error) {
      type('');
      pick(missing[0]);
    }
  }, [doc.turns.length]);
  const submit = () => {
    if (value.trim() && !busy && !doc.pending)
      act({ action: ai ? 'talk' : 'answer', text: value, key, confirm: ai });
  };
  return (
    <aside className="conversation">
      <div className="talk-head">
        <h3>
          <MessageCircle />
          讨论需求
        </h3>
        <div className="segments">
          <button aria-pressed={!ai} onClick={() => mode(false)}>
            本地引导
          </button>
          <button aria-pressed={ai} onClick={() => mode(true)}>
            与 AI 聊
          </button>
        </div>
      </div>
      <div className="talk-main" ref={container}>
        <Messages turns={doc.turns} />
        {doc.pending && (
          <div className="awaiting">
            <span className="dot" />
            正在等待 DSH {doc.pending.action === 'draft' ? '整理需求稿' : '回复'}…
            <button className="link" onClick={() => act({ action: 'cancel' })}>
              停止
            </button>
          </div>
        )}
        {doc.error && <p className="error-text">{doc.error}</p>}
      </div>
      <div className="talk-entry">
        {ai && !canChat ? (
          <div className="memo">
            <h4>需要连接 DSH</h4>
            <p>可以启动 DSH 版继续对话，也可以用本地引导整理已有决定，或复制文档交给常用 AI。</p>
          </div>
        ) : (
          <>
            {!ai && (
              <>
                <div className="talk-fields">
                  {fields.map(([k], i) => (
                    <button
                      title={fields[i]![1]}
                      key={k}
                      aria-pressed={k === key}
                      onClick={() => {
                        pick(k);
                        type(doc.answers[k] || '');
                      }}
                    >
                      {doc.answers[k] && <Check />}
                      {['使用者', '痛点', '目标', '验收', '限制'][i]}
                    </button>
                  ))}
                </div>
                <b>{current[1]}</b>
              </>
            )}
            <textarea
              aria-label="讨论内容"
              placeholder={ai ? '告诉 AI 你的想法，或让它指出一个遗漏…' : current[2]}
              value={value}
              maxLength={2400}
              onChange={(e) => type(e.target.value)}
              onKeyDown={(e) => {
                if (!e.nativeEvent.isComposing && (e.ctrlKey || e.metaKey) && e.key === 'Enter') submit();
              }}
            />
            {ai && <small>会将本轮问题、文档和所选讨论摘录发给 DSH 默认模型。</small>}
            <div className="buttons">
              <button disabled={busy || !!doc.pending} onClick={() => expand(true)}>
                {ai ? 'AI 整理文档' : '生成本地草稿'}
              </button>
              <button className="primary" disabled={busy || !!doc.pending || !value.trim()} onClick={submit}>
                <Send />
                {ai ? '发送到 DSH' : '记录回答'}
              </button>
            </div>
          </>
        )}
      </div>
      {tip && (
        <Modal title={ai ? '请 AI 生成需求稿' : '按访谈回答生成新草稿'} close={() => expand(false)}>
          <div className="form-stack">
            <p>
              {ai
                ? '将当前需求、所选会话摘录和讨论记录发给 DSH 模型。返回的草稿仍需你核对。'
                : '会用已记录的回答和来源重新生成内容。未保存的输入不会加入，缺失项将标为待确认。'}{' '}
              当前版本保留在历史记录中。
            </p>
            <div className="buttons">
              <button onClick={() => expand(false)}>取消</button>
              <button
                className="primary"
                onClick={() => {
                  expand(false);
                  act({ action: ai ? 'aiDraft' : 'draft', confirm: ai });
                }}
              >
                {ai ? '发送并生成' : '生成新版本'}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </aside>
  );
}
function Sheet({ props, doc, create }: { props: Documents; doc: Requirement; create: () => void }) {
  const { board, refresh, toast, viewDoc } = props;
  const [mode, set] = useState<'plain' | 'formal' | 'tasks' | 'sources'>('plain'),
    [edit, editing] = useState(false),
    [revisions, versions] = useState(false);
  const [choose, select] = useState<string[]>([]),
    [pending, confirm] = useState<'confirm' | 'tasks'>(),
    [strategy, plan] = useState('fix');
  const [panel, switchTo] = useState(false);
  const { busy, error, run } = useAction();
  const c = doc.content;
  const update = async (body: Record<string, unknown>) => {
    await api<Requirement>(
      'requirement',
      { project: board.project.id, id: doc.id },
      { ...body, version: doc.version },
    );
    refresh();
    if (['edit', 'restore', 'draft'].includes(String(body.action))) toast('已生成新版本，请核对文档');
    if (body.action === 'tasks') {
      select([]);
      toast('已创建协作任务，可在协作任务中领取或复制');
    }
  };
  const act = (body: Record<string, unknown>) => void run(() => update(body));
  const split = c.slices;
  const unpublished = split.filter((s) => !s.taskId);
  const confirmed = doc.confirmed === doc.version;
  const plain = mode === 'plain';
  const ready = () => {
    select(unpublished.map((s) => s.id));
    confirm('tasks');
  };
  return (
    <div className={'spec-room' + (panel ? ' show-talk' : '')}>
      <div className="spec-toolbar">
        <select aria-label="选择需求" value={doc.id} onChange={(e) => viewDoc(e.target.value)}>
          {props.library.requirements.map((d) => (
            <option key={d.id} value={d.id}>
              {d.id} · {d.title}
            </option>
          ))}
        </select>
        <button className="icon" title="新建需求" aria-label="新建需求" onClick={create}>
          <Plus />
        </button>
        <span className="spacer" />
        <button className="talk-switch" onClick={() => switchTo(!panel)}>
          {panel ? '看文档' : '聊需求'}
        </button>
        <button title="历史版本" aria-label="历史版本" onClick={() => versions(true)}>
          <History />
          <span>版本</span>
        </button>
        <ToDsh
          title={doc.id + ' · ' + c.title}
          className="spec-to-dsh"
          label="交给 DSH"
          text={
            '请对照 #' +
            doc.id +
            ' 讨论尚未明确的范围和验收方式，暂不修改项目。\n\n' +
            exportSpec({ ...doc, sources: [] }, plain).slice(0, 16000)
          }
        />
        <button
          title="复制需求"
          aria-label="复制需求"
          onClick={() => copy(exportSpec(doc, plain), toast, '已复制需求说明')}
        >
          <Copy />
          <span>复制</span>
        </button>
        <button
          title="导出离线评审页，不附原聊天"
          aria-label="导出评审页"
          onClick={() => download(reviewHtml(doc), doc.id + '-v' + doc.version + '-评审.html')}
        >
          <BookOpen />
          <span>评审页</span>
        </button>
        <button
          title="导出需求"
          aria-label="导出需求"
          onClick={() =>
            download(exportSpec(doc, plain), doc.id + '-v' + doc.version + (plain ? '-通俗版' : '') + '.md')
          }
        >
          <Download />
          <span>导出</span>
        </button>
      </div>
      <div className="spec-split">
        <Discussion doc={doc} act={act} busy={busy} canChat={props.library.canChat} />
        <article className="scroll-page spec-body">
          <div className="spec-inner">
            <div className="line-title">
              <code>
                {doc.id} · v{doc.version}
              </code>
              <span className={'work-state ' + (confirmed ? 'accepted' : 'ready')}>
                {confirmed ? '已确认' : '讨论稿'}
              </span>
              <span className="spacer" />
              <small>{{ human: '人工编辑', local: '本地整理', dsh: 'DSH 整理' }[doc.generatedBy]}</small>
            </div>
            <h1>{c.title}</h1>
            <div className="detail-tabs">
              {(
                [
                  ['plain', '通俗版'],
                  ['formal', '需求文档'],
                  ['tasks', '任务拆分 ' + split.length],
                  ['sources', '讨论来源'],
                ] as const
              ).map(([k, label]) => (
                <button key={k} aria-current={mode === k} onClick={() => set(k)}>
                  {label}
                </button>
              ))}
            </div>
            <FormError error={error} />
            {mode === 'sources' ? (
              <div className="spec-source">
                {!doc.sources.length && (
                  <p className="helper">这份需求从新想法开始，左侧保留了访谈和讨论记录。</p>
                )}
                {doc.sources.map((s) => (
                  <div className="memo" key={s.id}>
                    {s.thread ? (
                      <button className="link" onClick={() => props.viewThread(s.thread)}>
                        {s.title}
                        <ArrowRight />
                      </button>
                    ) : (
                      <b>{s.title} · </b>
                    )}
                    <small>
                      {s.who === 'user' ? '用户' : '助手'} · {when(s.at, true)}
                    </small>
                    <p>{s.body}</p>
                  </div>
                ))}
              </div>
            ) : mode === 'tasks' ? (
              <div className="spec-source">
                <p className="helper">
                  每项都能独立交付。批量创建前需要确认需求版本，创建后可在协作任务中分别安排执行。
                </p>
                {split.map((s, i) => (
                  <div className="slice" key={s.id}>
                    <div className="line-title">
                      <code>0{i + 1}</code>
                      <h3>{s.title}</h3>
                    </div>
                    <p>{s.goal}</p>
                    <p>
                      <b>通过条件</b>
                      {s.acceptance}
                    </p>
                    {s.taskId ? (
                      <button className="link" onClick={() => props.work(s.taskId)}>
                        打开 {s.taskId}
                        <ArrowRight />
                      </button>
                    ) : (
                      <button
                        className="link"
                        onClick={() =>
                          props.compose({
                            goal: '[' + doc.id + ' v' + doc.version + '] ' + s.goal,
                            acceptance: s.acceptance,
                            constraints: c.limits,
                            strategy: 'fix',
                          })
                        }
                      >
                        <Sparkles />
                        预览 AI 上下文
                      </button>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <>
                <div className="spec-intro">
                  <BookOpen />
                  <p>{plain ? plainWords(c.plain) : c.plain}</p>
                </div>
                {(['people', 'pain', 'result', 'checks', 'limits', 'questions'] as const).map((k, i) => (
                  <section className="spec-part" key={k}>
                    <h3>
                      <span>0{i + 1}</span>
                      {plain
                        ? [
                            '谁会用到',
                            '现在有什么麻烦',
                            '做完会怎样',
                            '我们怎么检查',
                            '这次先不做什么',
                            '还有什么要问清',
                          ][i]
                        : labels[k]}
                    </h3>
                    <p>{(plain ? plainWords(c[k]) : c[k]) || '暂无已记录的待确认项。'}</p>
                  </section>
                ))}
              </>
            )}
            <div className="doc-actions">
              <button disabled={!!doc.pending} onClick={() => editing(true)}>
                <Pencil />
                编辑文档
              </button>
              <button
                className="text-subtle"
                title="复制 DSH 引用"
                onClick={() => copy('#' + doc.id, toast, '已复制需求引用')}
              >
                #{doc.id}
              </button>
              <span className="spacer" />
              {confirmed ? (
                <button className="primary" disabled={!unpublished.length} onClick={ready}>
                  <GitBranch />
                  {unpublished.length ? '批量创建任务' : '已全部建立'}
                </button>
              ) : (
                <button className="primary" disabled={busy || !!doc.pending} onClick={() => confirm('confirm')}>
                  <CheckCheck />
                  确认需求
                </button>
              )}
            </div>
          </div>
        </article>
      </div>
      {edit && (
        <EditDoc
          doc={doc}
          close={() => editing(false)}
          save={(content) => update({ action: 'edit', content })}
        />
      )}
      {revisions && (
        <Modal title="历史版本" close={() => versions(false)}>
          <div className="form-stack">
            <p>当前 v{doc.version} · 最多保留最近 12 个旧版本。恢复会生成新的讨论稿。</p>
            {doc.versions.length === 0 && <small>尚未生成其他版本。</small>}
            {doc.versions.map((v) => (
              <details key={v.version} className="past-doc">
                <summary>
                  v{v.version} · {v.content.title} · {when(v.at, true)}
                </summary>
                <small>红色为旧内容，绿色为当前版本新增内容。</small>
                <pre>
                  {lineDiff(
                    exportSpec({ ...doc, version: v.version, content: v.content, sources: [] }),
                    exportSpec({ ...doc, sources: [] }),
                  ).lines?.map((l, i) => (
                    <div key={i} className={'diff-' + l.type}>
                      {l.type === 'add' ? '+ ' : l.type === 'remove' ? '− ' : '  '}
                      {l.value}
                    </div>
                  ))}
                </pre>
                <button
                  onClick={() => {
                    act({ action: 'restore', past: v.version });
                    versions(false);
                  }}
                >
                  <RotateCcw />
                  恢复为新版本
                </button>
              </details>
            ))}
          </div>
        </Modal>
      )}
      {pending && (
        <Modal
          title={pending === 'confirm' ? '确认当前需求版本' : '建立协作任务'}
          close={() => confirm(undefined)}
          busy={busy}
        >
          <div className="form-stack">
            {pending === 'confirm' ? (
              <>
                <p>
                  确认「{c.title}」v{doc.version} 的目标、范围与验收条件。之后再次编辑会生成新的讨论稿。
                </p>
                {c.questions && (
                  <p className="warm-note">
                    仍需核对的事项
                    <br />
                    {c.questions}
                  </p>
                )}
              </>
            ) : (
              <>
                <p>为选中的分工建立独立任务。只创建记录和可领取的指令，不会发送模型请求。</p>
                {unpublished.map((s) => (
                  <label key={s.id} className="tick">
                    <input
                      type="checkbox"
                      checked={choose.includes(s.id)}
                      onChange={() => select(flip(choose, s.id))}
                    />
                    {s.title}
                  </label>
                ))}
                <label>
                  每项的执行方式
                  <select value={strategy} onChange={(e) => plan(e.target.value)}>
                    <option value="fix">实现与验证</option>
                    <option value="team">多 Agent 协作</option>
                    <option value="ask">只读分析</option>
                  </select>
                </label>
              </>
            )}
            <FormError error={error} />
            <div className="buttons">
              <button onClick={() => confirm(undefined)}>取消</button>
              <button
                className="primary"
                disabled={busy || (pending === 'tasks' && !choose.length)}
                onClick={() =>
                  run(async () => {
                    await update({ action: pending, ids: choose, strategy });
                    confirm(undefined);
                    if (pending === 'confirm') set('tasks');
                  })
                }
              >
                {pending === 'confirm' ? '确认此版本' : '创建 ' + choose.length + ' 个任务'}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
export function Workshop(props: Documents) {
  const [creating, create] = useState(false);
  const id =
    props.library.requirements.find((r) => r.id === props.record)?.id ||
    props.library.requirements[0]?.id ||
    '';
  const { data, error } = useLoad<Requirement>(
    id ? 'requirement' : '',
    props.board.project.id,
    props.board.revision,
    { id },
  );
  return (
    <>
      {data && data.id === id ? (
        <Sheet key={id} doc={data} props={props} create={() => create(true)} />
      ) : id ? (
        <div className="boot">{error || '正在载入文档…'}</div>
      ) : (
        <div className="workshop-welcome blank-main">
          <div className="orbit">
            <BookOpen />
          </div>
          <h2>把想法聊成大家都能看懂的需求</h2>
          <p>先从使用者和实际问题聊起，再整理成通俗说明、验收条件和可以单独交付的任务。</p>
          <div className="buttons">
            <button onClick={() => props.viewThread('')}>
              <MessageCircle />
              从会话提取
            </button>
            <button className="primary" onClick={() => create(true)}>
              <Plus />
              新建需求
            </button>
          </div>
        </div>
      )}
      {creating && <NewDocument {...props} close={() => create(false)} />}
    </>
  );
}
