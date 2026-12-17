import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Braces,
  CheckCheck,
  ChevronDown,
  ChevronRight,
  CircleCheck,
  Clipboard,
  ClipboardCheck,
  Clock3,
  Combine,
  Copy,
  Download,
  Ellipsis,
  EyeOff,
  FlaskConical,
  GitBranch,
  Hash,
  History,
  ListChecks,
  LocateFixed,
  MessageSquare,
  Play,
  Radio,
  RefreshCw,
  RotateCcw,
  ScanLine,
  Send,
  SquareTerminal,
  Waypoints,
  Zap,
} from 'lucide-react';
import { type Action, type Board, type Detail, type Observation, type Stage, kindNames } from '../shared/model';
import { pathname } from '../shared/privacy';
import { CodeView, Locations } from './code';
import { FileSearch } from 'lucide-react';
import { ToDsh } from './native';
import { Sparkles, GitFork } from 'lucide-react';
import { copy, download, type Feedback, KindTag, Priority, serviceOrigin, Status, when } from './common';

export type Subview = 'locate' | 'replay' | 'history' | 'verify';
export const subviews = [
  ['locate', '定位分析', LocateFixed],
  ['replay', '现场回放', History],
  ['history', '处理记录', MessageSquare],
  ['verify', '复测验证', CircleCheck],
] as const;
interface Props {
  board: Board;
  detail: Detail;
  tab: Subview;
  setTab: (tab: Subview) => void;
  leave: () => void;
  open: (id: string) => void;
  mutate: (action: Action) => Promise<boolean>;
  sample: (uid: string) => void;
  toast: Feedback;
  busy: boolean;
  rescan: () => void;
  lab: (fixed: boolean) => void;
  newRule: () => void;
  lookup: () => void;
  showBrief: () => void;
  toAI: () => void;
  architecture: () => void;
  linked?: { id: string; open: () => void };
}
function LocationPanel({ board, detail: d, toast, setTab, open, rescan, busy, newRule, lookup }: Props) {
  const [pick, choose] = useState(d.startAt);
  const selected = d.locations[pick] ? pick : d.startAt;
  const [steps, showSteps] = useState(false);
  const f = d.finding;
  const linked = d.related;
  return (
    <div className="analysis view-fade">
      <div className="insight">
        <div className="line-title">
          <ScanLine />
          <strong>{f.rule?.name || f.headline}</strong>
          <span className="spacer" />
          {f.rule ? (
            <span className="rule-id" title={f.rule.name}>
              <Zap />
              命中规则
            </span>
          ) : (
            <button className="text-subtle" onClick={newRule}>
              添加规则
              <ArrowUpRight />
            </button>
          )}
        </div>
        <p>{f.explanation}</p>
      </div>
      <div className="subhead">
        <h3>
          <Waypoints />
          定位路径
        </h3>
        <span className="spacer" />
        <button className="text-subtle" onClick={lookup}>
          <FileSearch />
          手动定位
        </button>
        <button
          className="text-subtle"
          onClick={rescan}
          disabled={busy}
          title={'已索引 ' + board.project.files + ' 个源文件'}
        >
          <RefreshCw />
          重新索引
        </button>
      </div>
      {d.anchor && !d.locations.some((l) => l.role === 'manual') && (
        <p className="error-text">原来固定的文件不在索引中，请重新选择位置。</p>
      )}
      <Locations detail={d} selected={selected} choose={choose} />
      <CodeView
        project={board.project.id}
        detail={d}
        selected={selected}
        toast={toast}
        revision={board.project.indexed}
      />
      {linked.length > 0 && (
        <div className="related">
          <h3>
            <Combine />
            关联问题
          </h3>
          {linked.map((l) => (
            <button key={l.id} onClick={() => open(l.id)}>
              <code>{l.id}</code>
              {l.title}
              <span>{l.reason}</span>
              <ChevronRight />
            </button>
          ))}
        </div>
      )}
      <section className="next-steps">
        <button aria-expanded={steps} onClick={() => showSteps(!steps)}>
          <ListChecks />
          排查步骤与复测标准
          <span className="spacer" />
          <ChevronDown />
        </button>
        {steps && (
          <div className="steps-body">
            <ol>
              {f.steps.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ol>
            <p>{f.verify}</p>
            <button className="link" onClick={() => setTab('verify')}>
              进入复测 <ArrowRight />
            </button>
          </div>
        )}
      </section>
    </div>
  );
}
function Replay({ detail: d, sample, toast, setTab }: Props) {
  const e = d.event;
  const items = [
    ...e.crumbs.map((c) => ({
      ...c,
      kind: ({ click: '点击', navigation: '导航', request: '请求', interaction: '操作' } as const)[c.kind],
    })),
    {
      at: e.capturedAt ?? e.at,
      kind: kindNames[e.kind],
      label: e.method ? e.method + ' ' + pathname(e.url) + ' · ' + e.status : e.message,
    },
  ];
  const [step, setStep] = useState(items.length - 1);
  const [playing, play] = useState(false);
  useEffect(() => {
    if (!playing) return;
    const timer = setTimeout(() => {
      if (step >= items.length - 1) play(false);
      else setStep(step + 1);
    }, 850);
    return () => clearTimeout(timer);
  }, [playing, step, items.length]);
  const point = items[step] ?? items.at(-1)!;
  const info = [
    ['捕获时间', new Date(e.at).toLocaleString('zh-CN', { hour12: false })],
    [
      '采集来源',
      {
        demo: '本机演练',
        extension: '浏览器扩展',
        paste: '导入堆栈',
        manual: '手动记录',
        cli: '本地接口',
        sdk: '应用接入',
      }[e.channel],
    ],
    ['所在页面', e.page],
    ['请求地址', e.url],
    ['请求编号', e.trace],
    ['状态', e.status === undefined ? '' : e.status ? 'HTTP ' + e.status : '无响应'],
    ['耗时', e.duration !== undefined ? e.duration + ' ms' : ''],
    ['请求字段', e.fields?.join('、')],
    ['选中元素', e.element],
    ['页面布局', e.layout],
    ['预期结果', e.expected],
    ['错误原文', e.message],
  ].filter((row) => row[1]);
  return (
    <div className="replay view-fade">
      <div className="sample-select">
        <h3>
          <Clock3 />
          发生记录 <small>最近 {d.samples.length} 次</small>
        </h3>
        <select aria-label="选择发生记录" value={e.uid} onChange={(v) => sample(v.target.value)}>
          {d.samples.map((s, i) => (
            <option value={s.uid} key={s.uid}>
              第 {d.count - i} 次 · {when(s.at, true)}
              {!i ? '（最新）' : ''}
            </option>
          ))}
        </select>
      </div>
      <div className="player">
        <div className="player-now">
          <span className="step-counter">
            {step + 1} / {items.length}
          </span>
          <span>{point.kind}</span>
          <strong title={point.label}>{point.label}</strong>
        </div>
        {items.length > 1 && (
          <div className="player-range">
            <button
              className="icon"
              aria-label={playing ? '暂停回放' : '播放操作记录'}
              onClick={() => {
                if (!playing && step === items.length - 1) setStep(0);
                play(!playing);
              }}
            >
              {playing ? <span>Ⅱ</span> : <Play />}
            </button>
            <input
              type="range"
              min={0}
              max={items.length - 1}
              value={step}
              aria-label="操作时间线"
              onChange={(ev) => {
                play(false);
                setStep(Number(ev.target.value));
              }}
            />
          </div>
        )}
        {items.map((item, i) => (
          <button
            key={i}
            aria-current={i === step}
            className={'replay-line' + (i === items.length - 1 ? ' fail' : '')}
            onClick={() => {
              play(false);
              setStep(i);
            }}
          >
            <span>{when(item.at)}</span>
            <i />
            <b>{item.kind}</b>
            <span>{item.label}</span>
          </button>
        ))}
        {items.length === 1 && <p className="helper">本次只记录了异常，没有此前的交互信息。</p>}
      </div>
      <div className="subhead">
        <h3>
          <SquareTerminal />
          现场证据
        </h3>
      </div>
      <dl className="facts">
        {info.map(([key, value]) => (
          <div key={key}>
            <dt>{key}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      {e.frames.length > 0 && (
        <>
          <div className="subhead">
            <h3>
              <Braces />
              应用堆栈
            </h3>
            <button
              className="text-subtle"
              onClick={() =>
                void copy(e.frames.map((f) => (f.fn || '') + ' ' + f.file + ':' + f.line).join('\n'), toast)
              }
            >
              <Copy />
              复制
            </button>
          </div>
          <div className="frames">
            {e.frames.map((f, i) => (
              <code key={i}>
                <b>{f.fn}</b> {f.file}:{f.line}
                {f.column ? ':' + f.column : ''}
              </code>
            ))}
          </div>
        </>
      )}
      <button className="link" onClick={() => setTab('locate')}>
        按这次现场定位 <ArrowRight />
      </button>
    </div>
  );
}

function Log({ detail: d, mutate, busy }: Props) {
  const [note, type] = useState('');
  async function submit() {
    if (note.trim() && (await mutate({ type: 'note', text: note }))) type('');
  }
  return (
    <div className="journal view-fade">
      <div className="note-form">
        <textarea
          aria-label="排查记录"
          placeholder="记下排查结果、修复位置或待确认的假设…"
          value={note}
          maxLength={1000}
          onChange={(e) => type(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) void submit();
          }}
        />
        <div>
          <small>Ctrl + Enter 保存</small>
          <button className="primary" disabled={busy || !note.trim()} onClick={submit}>
            <Send />
            添加记录
          </button>
        </div>
      </div>
      <div className="history-list">
        {d.log.map((l, i) => (
          <div key={l.at + '-' + i} className={'activity ' + l.type}>
            <i />
            <div>
              <small>{when(l.at, true)}</small>
              <p>{l.text}</p>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
function observationCard(title: string, event?: Observation) {
  return (
    <div className="compare-event">
      <small>{title}</small>
      {event ? (
        <>
          <strong className={event.ok ? 'green' : 'red'}>
            {event.status !== undefined ? 'HTTP ' + event.status : kindNames[event.kind]}
          </strong>
          <span>{event.message}</span>
          <small>
            {when(event.at)}
            {event.duration !== undefined && ' · ' + event.duration + ' ms'}
          </small>
        </>
      ) : (
        <>
          <strong>等待复测</strong>
          <span>请重新执行原操作</span>
        </>
      )}
    </div>
  );
}
function Verify({ board, detail: d, mutate, busy, lab, setTab }: Props) {
  const [text, type] = useState('');
  const c = d.check,
    pending = d.state === 'checking';
  const http = !!(c?.before ?? d.event).method;
  const demo = d.event.channel === 'demo' && board.project.demo;
  return (
    <div className="verify view-fade">
      <div className="insight">
        <div className="line-title">
          <ClipboardCheck />
          <strong>通过标准</strong>
        </div>
        <p>{d.finding.verify}</p>
      </div>
      <div className="subhead">
        <h3>
          <GitBranch />
          前后对比
        </h3>
        {c && <small>开始于 {when(c.since, true)}</small>}
      </div>
      <div className="compare">
        {observationCard('修复前', c?.before ?? d.event)}
        <ArrowRight />
        {c?.confirmation && !c.after ? (
          <div className="compare-event">
            <small>复测结果</small>
            <strong className="green">人工确认</strong>
            <span>{c.confirmation.text}</span>
            <small>{when(c.confirmation.at)}</small>
          </div>
        ) : (
          observationCard('复测结果', c?.after)
        )}
      </div>
      {pending ? (
        <>
          <div className={'verify-signal ' + (c?.outcome || '')}>
            {c?.outcome === 'passed' ? <CircleCheck /> : <Radio />}
            <p>
              {c?.outcome === 'passed'
                ? '已捕获同页、同方法、同地址的成功响应。请核对业务结果后再确认解决。'
                : http
                  ? '正在等待同一页面、方法和地址的新请求。没有成功记录时，请填写实际复测结果。'
                  : '请在原场景再次操作，并记录实际结果。没有新报错不能单独证明问题已解决。'}
            </p>
          </div>
          {demo && (
            <button className="outline-accent" onClick={() => lab(true)} disabled={busy}>
              <FlaskConical />
              运行修复版演练
            </button>
          )}
          <label>
            实际复测结果
            <textarea
              value={text}
              onChange={(e) => type(e.target.value)}
              maxLength={800}
              placeholder="例如：原订单已支付，实收金额与订单一致。"
            />
          </label>
          <div className="buttons">
            <button
              disabled={busy}
              onClick={() => mutate({ type: 'state', state: 'working', text: text || '需要继续修复' })}
            >
              继续修复
            </button>
            <button
              className="primary"
              disabled={busy || (!text.trim() && c?.outcome !== 'passed')}
              onClick={() => mutate({ type: 'state', state: 'resolved', text })}
            >
              <CheckCheck />
              确认解决
            </button>
          </div>
        </>
      ) : d.state === 'resolved' ? (
        <div className="verify-signal passed">
          <CheckCheck />
          <span>已确认解决。相同问题再次出现时会自动重开。</span>
          <button className="link" onClick={() => setTab('history')}>
            查看记录
          </button>
        </div>
      ) : (
        <>
          <p className="helper">
            {c?.outcome === 'failed'
              ? '上次复测仍有异常，修复后可重新验证。'
              : '开始验证会保留最新现场作为基线。原页面上的操作需要你亲自执行。'}
          </p>
          <button
            className="primary"
            disabled={busy}
            onClick={() => mutate({ type: 'state', state: 'checking' })}
          >
            <Play />
            开始验证
          </button>
        </>
      )}
    </div>
  );
}

export function Inspector(props: Props) {
  const { detail: d, tab, setTab, mutate, busy, toast, leave, sample, lab, showBrief, newRule } = props;
  const [menu, toggle] = useState(false);
  const more = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const old = d.event.uid !== d.samples[0]?.uid;
  useEffect(() => {
    scroller.current?.scrollTo(0, 0);
    toggle(false);
  }, [d.id, tab]);
  useEffect(() => {
    if (!menu) return;
    const down = (e: PointerEvent) => {
      if (!more.current?.contains(e.target as Node)) toggle(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') toggle(false);
    };
    document.addEventListener('pointerdown', down);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('pointerdown', down);
      document.removeEventListener('keydown', key);
    };
  }, [menu]);
  const change = (state: Stage) => {
    toggle(false);
    void mutate({ type: 'state', state });
  };
  const Page = tab === 'replay' ? Replay : tab === 'verify' ? Verify : tab === 'history' ? Log : LocationPanel;
  return (
    <article className="inspector" aria-label="问题详情" ref={scroller}>
      <div className="inspect-inner">
        <div className="detail-bar">
          <button className="icon back" aria-label="返回列表" onClick={leave}>
            <ArrowLeft />
          </button>
          <button
            className="ticket-id"
            onClick={() => {
              const params = new URLSearchParams(location.hash.slice(1));
              params.set('i', d.id);
              void copy(serviceOrigin + '/#' + params, toast, '已复制问题链接');
            }}
            title="复制问题链接"
          >
            <Hash />
            {d.id}
          </button>
          <Status stage={d.state} />
          <span className="spacer" />
          <ToDsh
            title={d.title}
            source={d.id + ' · ' + d.title}
            text={'请结合 #' + d.id + ' 核对根因和实际影响，先说明依据和验证方式。\n\n' + d.brief}
            label="发到原会话"
            className="issue-to-dsh"
          />
          {props.linked && (
            <button className="link related-task" onClick={props.linked.open}>
              {props.linked.id}
              <ArrowUpRight />
            </button>
          )}
          <button
            className="brief-top subtle"
            title="复制包含证据与复测步骤的简报"
            onClick={() => void copy(d.brief, toast, '诊断简报已复制，可粘贴给开发者或 AI')}
          >
            <Copy />
            <span>复制简报</span>
          </button>
          <button className="primary handoff" onClick={props.toAI}>
            <Sparkles />
            交给 AI
          </button>
          {d.state === 'open' ? (
            <button className="subtle" disabled={busy} onClick={() => change('working')}>
              <Play />
              开始处理
            </button>
          ) : d.state === 'working' ? (
            <button className="primary" disabled={busy} onClick={() => change('checking')}>
              <CircleCheck />
              开始验证
            </button>
          ) : d.state === 'checking' ? (
            <button className="primary" onClick={() => setTab('verify')}>
              <CircleCheck />
              查看复测
            </button>
          ) : (
            <button disabled={busy} onClick={() => change('open')}>
              <RotateCcw />
              重新打开
            </button>
          )}
          <div className="relative" ref={more}>
            <button className="icon" aria-label="更多操作" aria-expanded={menu} onClick={() => toggle(!menu)}>
              <Ellipsis />
            </button>
            {menu && (
              <div className="menu detail-menu" onClick={() => toggle(false)}>
                <ToDsh title={d.title} text={d.brief} label="带回 DSH 会话" />
                <button
                  onClick={() => void copy('#' + d.id, toast, '已复制引用，在同项目的 DSH 聊天中粘贴即可')}
                >
                  <Hash />
                  复制 DSH 引用
                </button>
                <button onClick={props.architecture}>
                  <GitFork />
                  在项目架构中查看
                </button>
                {props.linked && <button onClick={props.linked.open}>查看任务 {props.linked.id}</button>}
                <button onClick={showBrief}>
                  <Clipboard />
                  预览诊断简报
                </button>
                <button onClick={() => download(d.brief, d.id + '.md')}>
                  <Download />
                  导出 Markdown
                </button>
                <button onClick={newRule}>
                  <Zap />
                  用这条问题建规则
                </button>
                {d.state === 'open' && (
                  <button onClick={() => change('checking')}>
                    <CircleCheck />
                    直接开始验证
                  </button>
                )}
                {d.state !== 'open' && (
                  <button onClick={() => change('open')}>
                    <RotateCcw />
                    移回待处理
                  </button>
                )}
                {d.state !== 'muted' && (
                  <button onClick={() => change('muted')}>
                    <EyeOff />
                    忽略同类问题
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
        <div className="detail-heading">
          <div className="headline">
            <h1>{d.title}</h1>
            {d.status !== undefined && <span className="http">{d.status || '无响应'}</span>}
          </div>
          {d.message !== d.title && d.kind !== 'exception' && <p className="message">{d.message}</p>}
          <div className="metadata">
            <Priority level={d.level} />
            <KindTag kind={d.kind} />
            <i />
            <span>
              <Clock3 />
              {when(d.last, true)}
            </span>
            <i />
            <button onClick={() => setTab('replay')}>发生 {d.count} 次</button>
            {d.owner && (
              <>
                <i />
                <span>{d.owner}</span>
              </>
            )}
          </div>
        </div>
        {old && (
          <div className="past-event">
            正在查看较早的现场{' '}
            <button className="link" onClick={() => sample('')}>
              回到最新
            </button>
          </div>
        )}
        <div className="detail-tabs" role="navigation" aria-label="详情视图">
          {subviews.map(([key, label, Icon]) => (
            <button key={key} aria-current={tab === key} onClick={() => setTab(key)}>
              <Icon />
              {label}
              {key === 'verify' && d.check?.outcome === 'passed' && <i className="dot" />}
            </button>
          ))}
        </div>
        <Page
          {...props}
          key={
            d.id +
            '-' +
            tab +
            (tab === 'locate' || tab === 'replay' ? d.event.uid : '') +
            (tab === 'locate' ? JSON.stringify(d.anchor) : '')
          }
        />
        {d.event.channel === 'demo' && tab === 'locate' && (
          <button className="demo-context" onClick={() => lab(d.state === 'checking')}>
            <FlaskConical />
            <span>演练项目 · 在本机复现这条问题</span>
            <ChevronRight />
          </button>
        )}
      </div>
    </article>
  );
}
