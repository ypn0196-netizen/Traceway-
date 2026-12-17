/** @jsxRuntime classic */
import * as React from 'react';
import type { Activity, Actor, CanvasPage, ChatEvidence, ConversationView } from '../shared/conversation';
import { composerSuggestion, lineFor } from '../shared/conversation';
import { Feed, tabKind, type Pane } from './feed';
import { WorkflowRoom } from './workflow-room';
import { flowStyles } from './flow-styles';
import { roomStyles } from './workflow-styles';
import { canvasStyles } from './styles';

type Injected = { twFeed: Feed; twInsert: (text: string) => boolean };
type UseInfo = () => { tab: { visible: boolean } };
type Host = {
  slots: {
    inject: (name: string, fn: () => unknown) => unknown;
    register: (params: Record<string, unknown>, component: unknown) => unknown;
  };
  effect: (start: () => () => void) => void;
  inject?: (names: string[], ready: (child: Host) => void) => void;
  sidebarRight?: Pane;
  sidebarRightTabs?: { register: (entry: Record<string, unknown>) => () => void };
};
const id = 'dsh-plugin-traceway/chat-canvas';
const labels: Record<CanvasPage, string> = { progress: '流程', evidence: '证据', draft: '文稿' };
const now = (at: number) =>
  new Date(at).toLocaleTimeString('zh-CN', {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
const stamp = (at: number) =>
  new Date(at).toLocaleString('zh-CN', {
    hour12: false,
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
const noop = () => () => {};
function useView(feed: Feed, visible = true) {
  return React.useSyncExternalStore(visible ? feed.watch : noop, feed.snapshot, feed.snapshot);
}
function Mark() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="17"
      height="17"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinejoin="round"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="m3 8 9-5 9 5-9 5zM3 12l9 5 9-5M3 16l9 5 9-5" />
    </svg>
  );
}
function Empty({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="tc-empty">
      <Mark />
      <strong>{title}</strong>
      <div>{children}</div>
    </section>
  );
}
function ActorRow({ job }: { job: Actor }) {
  const extras = [job.model, job.elapsed !== undefined ? (job.elapsed / 1000).toFixed(1) + ' 秒' : '']
    .filter(Boolean)
    .join(' · ');
  return (
    <div className="tc-actor" data-state={job.state}>
      <div className="tc-dot" aria-hidden="true">
        {job.state === 'done' ? '✓' : job.state === 'attention' ? '!' : job.state === 'stopped' ? '–' : ''}
      </div>
      <div className="tc-actor-body">
        <div className="tc-row">
          <strong>{job.name}</strong>
          <span className="tc-state">{job.label}</span>
        </div>
        <div className="tc-duty">{job.duty}</div>
        {job.question && <div className="tc-question">{job.question}</div>}
        {job.detail && job.detail !== job.duty && job.detail !== job.question && (
          <div className="tc-detail">{job.detail}</div>
        )}
        {job.files?.map((file, i) => (
          <div key={i} className="tc-path">
            {file}
          </div>
        ))}
        {extras && <div className="tc-subtle">{extras}</div>}
      </div>
    </div>
  );
}
function Stop({ feed, item }: { feed: Feed; item: Activity }) {
  const [confirm, set] = React.useState(false);
  const [err, error] = React.useState('');
  const [busy, run] = React.useState(false);
  if (!item.canStop) return null;
  return (
    <div className="tc-end">
      {confirm ? (
        <>
          <span>停止这一项后，已有改动会保留。</span>
          <div className="tc-row">
            <button
              type="button"
              className="tc-negative"
              disabled={busy}
              onClick={async () => {
                run(true);
                error('');
                try {
                  await feed.act('stop-activity', item.id);
                  set(false);
                } catch (e) {
                  error((e as Error).message);
                } finally {
                  run(false);
                }
              }}
            >
              {busy ? '正在请求停止' : '确认停止'}
            </button>
            <button type="button" onClick={() => set(false)}>
              取消
            </button>
          </div>
        </>
      ) : (
        <button type="button" className="tc-quiet" onClick={() => set(true)}>
          停止这项工作
        </button>
      )}
      {err && <div role="alert">{err}</div>}
    </div>
  );
}
function Work({ feed, item, stale }: { feed: Feed; item: Activity; stale: boolean }) {
  const actors = item.actors,
    count = actors.filter((a) => a.state === 'done').length;
  const running = actors.filter((a) => a.state === 'busy').length;
  return (
    <section className="tc-work">
      <div className="tc-row">
        <span className="tc-caption">
          {
            { team: item.id, experts: '专家协作', compare: '多方案对比', host: '原生会话', check: '工具运行' }[
              item.kind
            ]
          }
        </span>
        <span className="tc-state" data-state={item.state}>
          {stale ? '上次记录' : item.label}
        </span>
      </div>
      <div className="tc-title">{item.title}</div>
      <div className="tc-meta">{item.location}</div>
      {actors.length > 1 && (
        <div className="tc-count">
          {count} / {actors.length} 已交付
          {running ? ' · ' + running + ' 项' + (stale ? '上次显示运行中' : '执行中') : ''}
        </div>
      )}
      {actors.map((job, i) => (
        <ActorRow key={i} job={job} />
      ))}
      {item.outcome && <div className="tc-summary">{item.outcome}</div>}
      {!stale && <Stop item={item} feed={feed} />}
    </section>
  );
}
function Progress({
  v,
  feed,
  stale,
  compact,
}: {
  v: ConversationView;
  feed: Feed;
  stale: boolean;
  compact: boolean;
}) {
  const others = v.activities.filter((a) => !a.flow);
  return (
    <>
      <WorkflowRoom feed={feed} v={v} stale={stale} compact={compact} />
      {others.map((item, i) => (
        <Work key={item.id + ':' + i} feed={feed} item={item} stale={stale} />
      ))}
    </>
  );
}
function EvidenceRow({ e }: { e: ChatEvidence }) {
  return (
    <section className="tc-work">
      <div className="tc-row">
        <strong>{e.title}</strong>
        <span className="tc-state" data-state={e.state}>
          {e.label}
        </span>
      </div>
      <div className="tc-meta">
        {stamp(e.at)}
        {e.target ? ' · ' + e.target : ''}
      </div>
      {e.details.map((d, i) => (
        <div className="tc-detail" key={i}>
          {d}
        </div>
      ))}
    </section>
  );
}
function Evidence({ v }: { v: ConversationView }) {
  const change = v.changes;
  const hasVerify = change && v.evidence.some((e) => e.turnSeq === change.seq && e.tool === 'verify');
  const experts = v.activities.filter((a) => a.kind === 'experts' || a.kind === 'compare');
  return (
    <>
      {change && (
        <section className="tc-work">
          <div className="tc-caption">最近一次文件变更 · 第 {change.turn} 轮</div>
          <div className="tc-title">{change.total} 个文件有改动</div>
          {change.files.map((f, i) => (
            <div className="tc-file" key={i}>
              <span>{f.path}</span>
              <small>{f.binary ? '二进制' : f.oversized ? '摘要超限' : '+' + f.added + ' −' + f.deleted}</small>
            </div>
          ))}
          {change.partial && <div className="tc-summary">只能显示部分文件，未列出的位置仍需核对。</div>}
        </section>
      )}
      {experts.slice(0, 3).map((a) => (
        <section className="tc-work" key={a.id}>
          <div className="tc-caption">{a.location}</div>
          <div className="tc-title">{a.title}</div>
          {a.actors
            .flatMap((j) => j.files || [])
            .slice(0, 12)
            .map((f, i) => (
              <div key={i} className="tc-path">
                {f}
              </div>
            ))}
          {a.outcome && <div className="tc-detail">{a.outcome}</div>}
        </section>
      ))}
      {!change && !experts.length && !v.evidence.length ? (
        <Empty title="尚无本会话的检查记录">
          未获取到文件变更摘要或实测结果。助手的文字结论不会被当作验证通过。
        </Empty>
      ) : (
        !hasVerify && (
          <div className="tc-summary">
            {change ? '未找到与这轮改动对应的脚本实测记录。' : '没有本轮变更可绑定。'}{' '}
            不能据此判断测试通过或失败。
          </div>
        )
      )}
      {v.evidence.map((e) => (
        <EvidenceRow key={e.id} e={e} />
      ))}
    </>
  );
}
function Draft({ v, insert }: { v: ConversationView; insert: Injected['twInsert'] }) {
  const d = v.draft;
  const [notice, message] = React.useState('');
  if (!d)
    return (
      <Empty title="边聊边写">
        在原生输入框说「把刚才的讨论整理成一份画布文稿」，然后直接说「改短一点」或「恢复上一版」。
        <p>文稿仅保留在当前插件进程，重启后清空。</p>
      </Empty>
    );
  return (
    <section className="tc-work">
      <div className="tc-row">
        <span className="tc-caption">会话草稿 · v{d.revision}</span>
        <span className="tc-meta">{d.text.length} 字符</span>
      </div>
      <div className="tc-title">{d.title}</div>
      <div className="tc-doc">
        {d.text.split('\n').map((line, i) => {
          if (/^#{1,4}\s/.test(line)) return <strong key={i}>{line.replace(/^#{1,4}\s+/, '')}</strong>;
          return <div key={i}>{line || '\u00a0'}</div>;
        })}
      </div>
      <div className="tc-actions">
        <button
          type="button"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(d.text);
              message('已复制正文');
            } catch {
              message('请选中文稿内容手动复制。');
            }
          }}
        >
          复制正文
        </button>
        <button
          type="button"
          onClick={() => {
            try {
              message(insert('\n' + d.text + '\n') ? '已插入原生草稿，尚未发送。' : '输入区暂时不可编辑。');
            } catch {
              message('请先返回原会话。');
            }
          }}
        >
          插入草稿
        </button>
      </div>
      {notice && (
        <div className="tc-meta" role="status">
          {notice}
        </div>
      )}
      <div className="tc-meta">
        仅临时保存，重启后清空。{d.canUndo ? '可在聊天中说「恢复上一版」。' : '可以直接在原会话继续改稿。'}
      </div>
    </section>
  );
}
function Board({
  twFeed: feed,
  twInsert,
  inline = false,
  visible = true,
}: Injected & { inline?: boolean; visible?: boolean }) {
  const { value: v, problem, page } = useView(feed, visible);
  return (
    <div
      className={'tc-native tc-board' + (inline ? ' tc-inline' : '')}
      aria-label="寻迹实时画布"
      data-session={feed.session}
    >
      <div className="tc-heading">
        <div className="tc-row">
          <span className="tc-name">
            <Mark />
            {v?.workspace || '寻迹画布'}
          </span>
          {inline ? (
            <button type="button" onClick={feed.collapse}>
              收起
            </button>
          ) : (
            <span className="tc-subtle">{v ? now(v.at) + ' 更新' : '读取中'}</span>
          )}
        </div>
        <div className="tc-tabs" role="group" aria-label="画布内容">
          {(Object.keys(labels) as CanvasPage[]).map((k) => (
            <button type="button" key={k} aria-pressed={k === page} onClick={() => feed.select(k)}>
              {labels[k]}
              {k === 'draft' && v?.draft ? ' · v' + v.draft.revision : ''}
            </button>
          ))}
        </div>
        {problem && (
          <div className="tc-offline" role="status">
            {problem}{' '}
            <button type="button" onClick={feed.wake}>
              重试
            </button>
          </div>
        )}
      </div>
      <div
        key={page + ':' + feed.session}
        className={'tc-scroll' + (page === 'progress' ? ' tc-flow-scroll' : '')}
      >
        {!v ? (
          !problem && <div className="tc-meta">正在同步当前会话…</div>
        ) : !v.project ? (
          <Empty title="当前目录尚未接入">可以在「寻迹 · 引用」中核对当前项目，原生聊天可继续使用。</Empty>
        ) : page === 'progress' ? (
          visible && <Progress key={v.project} v={v} feed={feed} stale={!!problem} compact={inline} />
        ) : page === 'evidence' ? (
          <Evidence v={v} />
        ) : (
          <Draft v={v} insert={twInsert} key={v.draft?.revision} />
        )}
      </div>
    </div>
  );
}
function PaneBody(props: Injected & { useTabInfo?: UseInfo }) {
  const info = props.useTabInfo?.();
  return <Board {...props} visible={info?.tab?.visible !== false} key={props.twFeed.session} />;
}
function useVisibleNode() {
  const el = React.useRef<HTMLDivElement>(null);
  const [visible, show] = React.useState(false);
  React.useEffect(() => {
    if (!el.current || typeof IntersectionObserver === 'undefined') {
      show(true);
      return;
    }
    const observer = new IntersectionObserver((entries) => show(entries.some((e) => e.isIntersecting)));
    observer.observe(el.current);
    return () => observer.disconnect();
  }, []);
  return { el, visible };
}
function LiveDock(props: Injected & { input?: { draft?: string } }) {
  const { twFeed: feed } = props;
  const { el, visible } = useVisibleNode();
  const { value: v, inline, problem } = useView(feed, visible);
  const draft = typeof props.input?.draft === 'string' ? props.input.draft : '';
  const [suggestion, suggest] = React.useState('');
  const [dismissed, dismiss] = React.useState('');
  const [muted, mute] = React.useState(() => {
    try {
      return sessionStorage.getItem('tw-hints-off') === 'yes';
    } catch {
      return false;
    }
  });
  const hadDraft = React.useRef(false);
  React.useEffect(() => {
    if (hadDraft.current && !draft) feed.submitted();
    hadDraft.current = !!draft;
    const hint = muted ? '' : composerSuggestion(draft);
    if (!hint) {
      suggest('');
      return;
    }
    const timer = setTimeout(() => suggest(hint), 480);
    return () => clearTimeout(timer);
  }, [draft, feed, muted]);
  const status = v ? lineFor(v) : '';
  const showHint = suggestion && suggestion !== dismissed && !muted;
  const current = problem && status ? '进度连接中断 · 上次记录 ' + now(v!.at) : status;
  const hideHints = () => {
    try {
      sessionStorage.setItem('tw-hints-off', 'yes');
    } catch {}
    mute(true);
  };
  return (
    <div ref={el} className="tc-native tc-dock" data-session={feed.session}>
      {inline && <Board {...props} inline visible={visible} />}
      {!inline && current && (
        <button
          type="button"
          className="tc-line"
          aria-label={'查看当前进度 · ' + current}
          onClick={() => feed.open(v?.activities.length || v?.plan ? 'progress' : 'evidence')}
        >
          <Mark />
          <span role="status">{current}</span>
          <span aria-hidden="true">›</span>
        </button>
      )}
      {showHint && (
        <div className="tc-advice">
          <span>寻迹 · {suggestion}</span>
          <button type="button" onClick={() => dismiss(suggestion)}>
            忽略
          </button>
          <button type="button" title="此窗口内不再提示，重新打开客户端后恢复" onClick={hideHints}>
            静音
          </button>
        </div>
      )}
    </div>
  );
}
export function mount(ctx: Host, insertFor: (sid: string, text: string) => boolean) {
  const feeds = new Map<string, Feed>();
  let pane: Pane | undefined;
  const feedFor = (session: string) => {
    const previous = feeds.get(session);
    if (previous) return previous;
    const feed = new Feed(session, () => pane);
    feeds.set(session, feed);
    return feed;
  };
  const inject = (session: string): Injected => ({
    twFeed: feedFor(session),
    twInsert: (text) => insertFor(session, text),
  });
  ctx.effect(() => {
    const style = document.createElement('style');
    style.textContent = '__TRACEWAY_XY_CSS__' + canvasStyles + flowStyles + roomStyles;
    document.head.appendChild(style);
    return () => {
      style.remove();
      for (const feed of feeds.values()) feed.dispose();
      feeds.clear();
    };
  });
  ctx.slots.inject('conversation.input.dock', () =>
    ctx.slots.register(
      {
        name: 'conversation.input.dock',
        id: 'traceway-native-progress',
        order: 25,
        inject,
      },
      LiveDock,
    ),
  );
  ctx.inject?.(['sidebarRightTabs', 'sidebarRight'], (host) => {
    if (!host.sidebarRightTabs || !host.sidebarRight) return;
    pane = host.sidebarRight;
    host.effect(() => {
      const dispose = host.sidebarRightTabs!.register({
        id,
        kind: tabKind,
        title: () => '寻迹画布',
        guide: [
          {
            id: 'current',
            order: 40,
            title: () => '寻迹画布',
            description: () => '查看当前会话的协作、证据和文稿',
          },
        ],
      });
      return () => {
        pane = undefined;
        dispose();
      };
    });
    host.slots.inject('sidebar.right.pane.tab', () =>
      host.slots.register({ name: 'sidebar.right.pane.tab', key: id, inject }, PaneBody),
    );
  });
  return {
    open: (session: string) => feedFor(session).open(),
    wake: (session: string) => feeds.get(session)?.wake(),
  };
}
