import { useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  AlertCircle,
  ArrowDownWideNarrow,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronsUpDown,
  CircleCheck,
  CircleDashed,
  CircleDot,
  CloudOff,
  CornerDownLeft,
  EyeOff,
  FlaskConical,
  Folder,
  FolderPlus,
  Inbox,
  Keyboard,
  ListFilter,
  Moon,
  Network,
  PanelLeft,
  Plus,
  Puzzle,
  Search,
  Store,
  Sun,
  Timer,
  Waypoints,
  X,
  Zap,
} from 'lucide-react';
import {
  type Action,
  type Board,
  type Detail,
  type Kind,
  type Stage,
  type Summary,
  kindNames,
  kinds,
  stageNames,
} from '../shared/model';
import {
  age,
  api,
  copy,
  desktopService,
  fileName,
  type Feedback,
  KindTag,
  Modal,
  Priority,
  readable,
  when,
} from './common';
import { Inspector, subviews, type Subview } from './inspector';
import { Dialogs, type DialogName, type DialogState } from './dialogs';
import { ProblemMap } from './map';
import { FileSearch, Sparkles, Bot, GitFork, Workflow, BookOpenCheck, PlugZap } from 'lucide-react';
import { Compose, useLoad, type ProjectTools, type Starter } from './ai-compose';
import { Home, Guidelines, Integration } from './ai-home';
import { WorkRoom } from './work-room';
import { Architecture } from './blueprint';
import { Conversations, Workshop, NewDocument, type Documents } from './library';
import { Toolbox } from './toolbox';
import { Engineering } from './engineering';
import type { Library } from '../shared/discovery';
import { NotebookText, MessagesSquare, Wrench } from 'lucide-react';
import type { Studio } from '../shared/work';
import './lookup.css';
import './main.css';
import './panes.css';
import './dialogs.css';
import './responsive.css';
import './assistant.css';
import { DshProvider, DshRoom, type DshNavigation } from './native';
import { MessagesSquare as DshIcon } from 'lucide-react';

type Shelf = 'inbox' | Exclude<Stage, 'open'>;
const shelves = [
  ['inbox', '问题收件箱', Inbox],
  ['working', '处理中', CircleDashed],
  ['checking', '待验证', Timer],
  ['resolved', '已解决', CircleCheck],
  ['muted', '已忽略', EyeOff],
] as const;
interface Route {
  project: string;
  id: string;
  tab: Subview;
  shelf: Shelf;
  screen:
    | 'home'
    | 'inbox'
    | 'map'
    | 'architecture'
    | 'team'
    | 'threads'
    | 'specs'
    | 'utilities'
    | 'dsh'
    | 'engineering';
  chat: string;
  work: string;
  source: string;
}
function readRoute(): Route {
  const u = new URLSearchParams(location.hash.slice(1));
  return {
    project: u.get('p') || '',
    id: u.get('i') || '',
    chat: u.get('chat') || '',
    screen: [
      'inbox',
      'map',
      'architecture',
      'team',
      'threads',
      'specs',
      'utilities',
      'dsh',
      ...(desktopService ? ['engineering'] : []),
    ].includes(u.get('view') || '')
      ? (u.get('view') as Route['screen'])
      : u.has('i') || u.has('s')
        ? 'inbox'
        : 'home',
    work: u.get('task') || u.get('record') || '',
    source: u.get('file') || '',
    tab: subviews.find(([t]) => t === u.get('tab'))?.[0] || 'locate',
    shelf: shelves.find(([s]) => s === u.get('s'))?.[0] || 'inbox',
  };
}
function href(r: Route) {
  return (
    '#' +
    new URLSearchParams(
      Object.entries({
        p: r.project,
        chat: r.chat,
        view: r.screen === 'home' ? '' : r.screen,
        task: r.screen === 'team' ? r.work : '',
        record: ['threads', 'specs'].includes(r.screen) ? r.work : '',
        file: r.screen === 'architecture' ? r.source : '',
        s: r.shelf === 'inbox' ? '' : r.shelf,
        i: r.screen === 'inbox' ? r.id : '',
        tab: r.tab === 'locate' ? '' : r.tab,
      }).filter(([, v]) => v),
    ).toString()
  );
}
const onShelf = (s: Shelf, e: Summary) =>
  s === 'inbox' ? !['muted', 'resolved'].includes(e.state) : s === e.state;
const shelfFor = (e?: Summary): Shelf =>
  e && (e.state === 'muted' || e.state === 'resolved') ? e.state : 'inbox';
const match = (row: Summary, query: string) =>
  [
    row.title,
    row.id,
    row.file,
    row.level,
    row.message,
    row.page,
    row.path,
    row.status,
    row.owner,
    kindNames[row.kind],
    stageNames[row.state],
  ]
    .join(' ')
    .toLowerCase()
    .includes(query.trim().toLowerCase());

function Palette({
  board,
  docs,
  jump,
  close,
  projects,
  go,
  show,
}: {
  board: Board;
  docs: Documents;
  jump: (next: Route['screen']) => void;
  close: () => void;
  projects: boolean;
  go: (id: string, project?: string) => void;
  show: (d: DialogState) => void;
}) {
  const [q, search] = useState(''),
    [focus, select] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const items: { label: string; hint: string; handler: () => void; icon: typeof Search }[] = [];
  const needle = q
    .trim()
    .toLowerCase()
    .replace(/^#(?=(?:req|ai|tw)-)/, '');
  if (!projects)
    for (const e of board.entries.filter((e) => match(e, needle)).slice(0, 12))
      items.push({ label: e.title, hint: e.id, handler: () => go(e.id), icon: CircleDot });
  if (!projects) {
    const matches = (...words: string[]) => words.join(' ').toLowerCase().includes(needle);
    for (const r of docs.library.requirements.filter((r) => matches(r.id, r.title)).slice(0, 6))
      items.push({ label: r.title, hint: r.id, handler: () => docs.viewDoc(r.id), icon: NotebookText });
    for (const t of docs.studio.work.filter((t) => matches(t.id, t.title)).slice(0, 6))
      items.push({ label: t.title, hint: t.id, handler: () => docs.work(t.id), icon: Workflow });
    for (const c of docs.library.threads
      .filter((c) => matches(c.title, c.group, c.memo, c.excerpt, ...c.tags))
      .slice(0, 6))
      items.push({
        label: c.title,
        hint: c.archived ? '已归档会话' : '会话',
        handler: () => docs.viewThread(c.id),
        icon: MessagesSquare,
      });
    for (const [screen, label, icon] of [
      ['home', 'AI 工作台', Sparkles],
      ['dsh', 'DSH 项目与会话', DshIcon],
      ['specs', '需求工坊', NotebookText],
      ['threads', '会话整理', MessagesSquare],
      ['utilities', '开发工具箱', Wrench],
      ['engineering', '工程台 · 检查、审查与交接', ListFilter],
      ['team', '协作任务', Workflow],
      ['architecture', '项目架构', GitFork],
      ['map', '问题地图', Waypoints],
    ] as const) {
      if ((screen !== 'engineering' || desktopService) && matches(label))
        items.push({ label, hint: '前往', handler: () => jump(screen), icon });
    }
    if (needle)
      items.push({
        label: '让 AI 分析「' + q.trim().slice(0, 60) + '」',
        hint: '创建任务',
        handler: () => docs.compose({ goal: q.trim() }),
        icon: Bot,
      });
  }
  for (const p of board.projects.filter((p) => (p.title + p.root).toLowerCase().includes(needle)))
    items.push({
      label: p.title,
      hint:
        p.id === board.project.id ? '当前项目' : p.demo ? '演练项目' : p.nativeId ? 'DSH 工作区' : '本地项目',
      handler: () => go('', p.id),
      icon: p.demo ? Store : Folder,
    });
  for (const [key, label, icon] of [
    ['add', '接入本地项目', FolderPlus],
    ['capture', '录入问题', Plus],
    ['rules', '定位规则', Zap],
    ['connect', '接入管理', Puzzle],
    ['lookup', '检索项目源码', FileSearch],
    ['shortcuts', '键盘快捷键', Keyboard],
  ] as const) {
    if ((!projects || key === 'add') && label.includes(needle))
      items.push({ label, hint: '操作', icon, handler: () => show({ name: key }) });
  }
  useEffect(() => {
    box.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' });
  }, [focus]);
  return (
    <Modal title={projects ? '切换项目' : '快速查找'} close={close} variant="palette">
      <div className="query">
        <Search />
        <input
          data-focus
          aria-label="快速查找"
          placeholder={projects ? '查找本地项目…' : '搜索问题、会话、需求、任务或操作…'}
          value={q}
          onChange={(e) => {
            search(e.target.value);
            select(0);
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === 'Enter') {
              e.preventDefault();
              items[focus]?.handler();
            }
            if (items.length && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
              select((focus + items.length + (e.key === 'ArrowDown' ? 1 : -1)) % items.length);
              e.preventDefault();
            }
          }}
        />
      </div>
      <div ref={box} className="palette-list" role="listbox">
        {items.map(({ label, hint, handler, icon: Icon }, i) => (
          <button
            key={i}
            role="option"
            aria-selected={focus === i}
            onMouseMove={() => select(i)}
            onClick={handler}
          >
            <Icon />
            <strong>{label}</strong>
            <small>{hint}</small>
            {focus === i && <CornerDownLeft />}
          </button>
        ))}
        {!items.length && <p>没有匹配项</p>}
      </div>
    </Modal>
  );
}

function TicketRow({ entry: e, active, click }: { entry: Summary; active: boolean; click: () => void }) {
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (active) ref.current?.scrollIntoView({ block: 'nearest' });
  }, [active]);
  return (
    <button
      ref={ref}
      className={'ticket' + (active ? ' selected' : '')}
      onClick={click}
      aria-current={active}
      aria-label={e.id + ' ' + e.title}
    >
      <div className="ticket-top">
        <Priority level={e.level} />
        <KindTag kind={e.kind} />
        {e.regression ? (
          <span className="again">复发</span>
        ) : (
          (e.state === 'working' || e.state === 'checking') && (
            <span className="row-stage">{stageNames[e.state]}</span>
          )
        )}
        <span className="spacer" />
        <time title={when(e.last, true)}>{age(e.last)}</time>
      </div>
      <div className="ticket-main">
        <strong title={e.title}>{e.title}</strong>
        {e.status !== undefined && <span className="response-status">{e.status || '无响应'}</span>}
      </div>
      <div className="ticket-bottom">
        <code title={e.file || e.page || e.id}>{e.file ? fileName(e.file) : e.page || e.id}</code>
        <span className="spacer" />
        <span className="multiplier">{e.count} 次</span>
      </div>
    </button>
  );
}
function App() {
  const dock = !!desktopService && new URLSearchParams(location.search).get('dock') === '1';
  const [route, setRoute] = useState(readRoute);
  const [intent, composeIntent] = useState<Starter>();
  const [idea, writeIdea] = useState<string>();
  const [incoming, setIncoming] = useState(
    () => new URLSearchParams(location.hash.slice(1)).get('session') || '',
  );
  const [connecting, attach] = useState('');
  const pendingSession = useRef(incoming);
  const dockProject = useRef('');
  const [special, setSpecial] = useState<'rules' | 'mcp'>();
  const [board, setBoard] = useState<Board>(),
    [detail, setDetail] = useState<Detail>();
  const [online, connected] = useState(true),
    [error, fail] = useState(''),
    [detailError, failItem] = useState('');
  const [drawer, openDrawer] = useState(false),
    [compact, collapse] = useState(false);
  const [mobileDetail, mobile] = useState(!!route.id);
  const [filters, toggleFilters] = useState(false),
    [kind, setKind] = useState(''),
    [level, setLevel] = useState('');
  const [sort, order] = useState('priority'),
    [q, search] = useState('');
  const [revision, bump] = useState(0),
    [sample, setSample] = useState('');
  const [dark, theme] = useState(() => {
    const saved = localStorage.getItem('traceway-theme');
    return saved ? saved !== 'light' : !desktopService || matchMedia('(prefers-color-scheme: dark)').matches;
  });
  const [modal, show] = useState<DialogState>(),
    [busy, setBusy] = useState(false);
  const [notice, notify] = useState<{ text: string; type: string }>();
  const query = useRef<HTMLInputElement>(null),
    filterMenu = useRef<HTMLDivElement>(null);
  const refresh = () => bump((n) => n + 1);
  const toast: Feedback = (text, type = 'ok') => notify({ text, type });
  const dialog = (name: DialogName) => {
    show({ name });
    openDrawer(false);
    toggleFilters(false);
  };
  const close = () => show(undefined);
  const resetFilters = () => {
    search('');
    setKind('');
    setLevel('');
    toggleFilters(false);
  };
  const changeRoute = (patch: Partial<Route>, replace = false) => {
    const next = { ...route, ...patch };
    if (href(next) !== location.hash) history[replace ? 'replaceState' : 'pushState'](null, '', href(next));
    setRoute(next);
  };
  useEffect(() => {
    if (!incoming) return;
    const controller = new AbortController();
    void api<{ id?: string; root: string }>('session-target', {}, { session: incoming }, controller.signal)
      .then((target) => {
        if (controller.signal.aborted) return;
        if (target.id) {
          if (dock && !dockProject.current) dockProject.current = target.id;
          sessionStorage.setItem('tw-source:' + target.id, incoming);
          const next: Route = {
            ...readRoute(),
            project: target.id,
            chat: incoming,
            screen: dock ? 'engineering' : 'dsh',
          };
          setRoute(next);
          history.replaceState(null, '', href(next));
          localStorage.setItem('traceway-project', target.id);
        } else {
          attach(target.root);
          if (dock) fail('当前会话尚未接入项目，请从 DSH 打开已登记的工作区。');
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          toast(readable(err), 'error');
          if (dock) fail(readable(err));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setIncoming('');
      });
    return () => controller.abort();
  }, [incoming]);
  useEffect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    localStorage.setItem('traceway-theme', dark ? 'dark' : 'light');
  }, [dark]);
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => notify(undefined), 3300);
    return () => clearTimeout(t);
  }, [notice]);
  useEffect(() => {
    const onBack = () => {
      const next = readRoute();
      setRoute(next);
      mobile(!!next.id);
      setSample('');
      close();
      composeIntent(undefined);
      setSpecial(undefined);
      writeIdea(undefined);
      resetFilters();
    };
    window.addEventListener('popstate', onBack);
    const stream = new EventSource('./stream');
    let last = 0;
    stream.onopen = () => connected(true);
    stream.onerror = () => connected(false);
    stream.onmessage = (e) => {
      const next = Number(e.data);
      if ((last && last !== next) || last === 0) refresh();
      last = next;
    };
    const tick = setInterval(() => {
      if (!document.hidden) refresh();
    }, 30000);
    const visible = () => {
      if (!document.hidden) refresh();
    };
    document.addEventListener('visibilitychange', visible);
    return () => {
      stream.close();
      clearInterval(tick);
      window.removeEventListener('popstate', onBack);
      document.removeEventListener('visibilitychange', visible);
    };
  }, []);
  useEffect(() => {
    if (!filters) return;
    const down = (e: PointerEvent) => {
      if (!filterMenu.current?.contains(e.target as Node)) toggleFilters(false);
    };
    document.addEventListener('pointerdown', down);
    return () => document.removeEventListener('pointerdown', down);
  }, [filters]);
  useEffect(() => {
    const abort = new AbortController();
    void api<Board>('board', { project: route.project }, undefined, abort.signal)
      .then((data) => {
        if (abort.signal.aborted) return;
        setBoard(data);
        if (!dock || route.project) fail('');
        if (!route.project && !incoming && !dock) {
          const saved = localStorage.getItem('traceway-project');
          const firstWorkspace = desktopService && data.projects.find((p) => p.nativeId && !p.demo);
          const picked =
            saved && data.projects.some((p) => p.id === saved) && data.project.demo
              ? saved
              : firstWorkspace && data.project.demo
                ? firstWorkspace.id
                : data.project.id;
          const next = { ...readRoute(), project: picked };
          if (data.dsh && !new URLSearchParams(location.hash.slice(1)).has('view') && !next.id)
            next.screen = 'dsh';
          setRoute(next);
          history.replaceState(null, '', href(next));
        }
      })
      .catch((err) => {
        if (!abort.signal.aborted) fail(readable(err));
      });
    return () => abort.abort();
  }, [route.project, revision, incoming]);
  const entries = board?.entries ?? [];
  const rows = useMemo(() => {
    const result = entries.filter(
      (e) =>
        onShelf(route.shelf, e) && (!kind || e.kind === kind) && (!level || level === e.level) && match(e, q),
    );
    if (sort === 'last') result.sort((a, b) => b.last - a.last);
    if (sort === 'count') result.sort((a, b) => b.count - a.count);
    return result;
  }, [board, route.shelf, sort, kind, level, q]);
  const selected = rows.find((e) => e.id === route.id) ?? rows[0];
  const id = selected?.id || '';
  const project = board?.project.id || '';
  const studio = useLoad<Studio>('studio', project, board?.revision || 0);
  const library = useLoad<Library>('library', project, board?.revision || 0);
  const inbox = route.screen === 'inbox';
  useEffect(() => {
    if (!inbox || !project || project !== route.project) return;
    // The POST response for a new ticket may arrive before the refreshed list.
    // Keep that explicit target until its own project snapshot catches up.
    if (!route.id && id && !q && !kind && !level) changeRoute({ id }, true);
    const linked = entries.find((e) => e.id === route.id);
    if (linked && !onShelf(route.shelf, linked)) changeRoute({ shelf: shelfFor(linked) }, true);
  }, [id, inbox, route.id, route.shelf, project, route.project, kind, level, q, board?.revision]);
  useEffect(() => {
    if (!inbox || !id || !project || project !== route.project) {
      setDetail(undefined);
      return;
    }
    const ctrl = new AbortController();
    failItem('');
    void api<Detail>('detail', { project, id, sample }, undefined, ctrl.signal)
      .then((data) => {
        if (!ctrl.signal.aborted) setDetail(data);
      })
      .catch((err) => {
        if (!ctrl.signal.aborted) {
          if (sample) setSample('');
          else failItem(readable(err));
        }
      });
    return () => ctrl.abort();
  }, [inbox, project, route.project, id, sample, board?.revision, revision]);
  useEffect(() => {
    document.title =
      (inbox && selected ? selected.id + ' · ' : '') +
      (board?.project.title ? board.project.title + ' · ' : '') +
      'Traceway 寻迹';
  }, [id, project, inbox]);
  const switchProject = (next: string) => {
    close();
    resetFilters();
    openDrawer(false);
    setSample('');
    mobile(false);
    setDetail(undefined);
    if (next) localStorage.setItem('traceway-project', next);
    else localStorage.removeItem('traceway-project');
    changeRoute({
      project: next,
      chat: '',
      id: '',
      tab: 'locate',
      shelf: 'inbox',
      screen: 'home',
      work: '',
      source: '',
    });
    refresh();
  };
  function goto(next: string, verify = false, global = true) {
    const ticket = entries.find((e) => e.id === next);
    if (global) resetFilters();
    const shelf = global ? (verify ? 'inbox' : shelfFor(ticket)) : route.shelf;
    changeRoute({ project, id: next, shelf, tab: verify ? 'verify' : 'locate', screen: 'inbox' });
    setSample('');
    mobile(true);
    close();
    openDrawer(false);
    if (!ticket || global) refresh();
  }
  function chooseShelf(shelf: Shelf) {
    resetFilters();
    openDrawer(false);
    mobile(false);
    setSample('');
    changeRoute({ shelf, id: '', tab: 'locate', screen: 'inbox' });
  }
  function toggleMap() {
    close();
    openDrawer(false);
    toggleFilters(false);
    changeRoute({ screen: route.screen === 'map' ? 'inbox' : 'map' });
  }
  function setTab(tab: Subview) {
    changeRoute({ tab, id }, true);
  }
  const filtered = !!(level || kind || q);
  const item = detail?.id === id ? detail : undefined;
  function screen(next: Route['screen'], work = '', source = '') {
    openDrawer(false);
    close();
    setSpecial(undefined);
    composeIntent(undefined);
    changeRoute({ screen: next, work, source, tab: 'locate', shelf: 'inbox', id: '' });
  }
  function compose(seed: Starter = {}) {
    openDrawer(false);
    close();
    const first = seed.tickets?.length ? entries.find((e) => e.id === seed.tickets?.[0]) : undefined;
    composeIntent({ ...seed, goal: seed.goal?.trim() || (first ? '请定位并解决 ' + first.title : '') });
  }
  function forIssue() {
    if (!item) return;
    compose({
      tickets: [item.id, ...item.related.filter((r) => r.reason === '标记时关联').map((r) => r.id)].slice(0, 8),
      goal: item.kind === 'feedback' ? item.event.message : '请定位并解决 ' + item.title,
      acceptance: item.event.expected || item.finding.verify,
      strategy: 'fix',
    });
  }
  const autoAsk = useRef('');
  useEffect(() => {
    const link = new URLSearchParams(location.hash.slice(1));
    if (link.get('ask') !== '1' || !item || item.id !== link.get('i') || autoAsk.current === location.href)
      return;
    autoAsk.current = location.href;
    forIssue();
    link.delete('ask');
    history.replaceState(null, '', '#' + link);
  }, [item?.id, project]);
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (dock || e.isComposing || modal || document.querySelector('dialog[open]')) return;
      if (e.key === 'Escape') {
        if (filters || drawer) {
          toggleFilters(false);
          openDrawer(false);
          return;
        }
        if (route.screen === 'map') {
          toggleMap();
          return;
        }
        if (document.activeElement === query.current) {
          search('');
          query.current?.blur();
          return;
        }
        mobile(false);
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        dialog('palette');
        return;
      }
      if (
        e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        (e.target as HTMLElement).closest('input,select,textarea,[contenteditable]')
      )
        return;
      if (e.key.toLowerCase() === 'g') {
        toggleMap();
        return;
      }
      if (e.key.toLowerCase() === 'l') {
        show({ name: 'lookup', useCurrent: !!item && inbox });
        return;
      }
      if (e.key === '?') dialog('shortcuts');
      if (e.key.toLowerCase() === 'n') dialog('capture');
      if (e.key.toLowerCase() === 'a') {
        if (inbox && item) forIssue();
        else compose();
        return;
      }
      if (!inbox) return;
      if (e.key === '/') {
        e.preventDefault();
        mobile(false);
        setTimeout(() => query.current?.focus(), 0);
      }
      if (e.key.toLowerCase() === 'c' && item && !window.getSelection()?.toString())
        void copy(item.brief, toast, '诊断简报已复制');
      if ('1234'.includes(e.key) && item) setTab(subviews[Number(e.key) - 1]![0]);
      if (['k', 'j', 'ArrowUp', 'ArrowDown'].includes(e.key) && rows.length) {
        const i = Math.max(
          0,
          rows.findIndex((e) => e.id === id),
        );
        const next = rows[i + (e.key === 'j' || e.key === 'ArrowDown' ? 1 : -1)];
        if (next) {
          e.preventDefault();
          goto(next.id, false, false);
        }
      }
    }
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });
  async function mutate(action: Action) {
    if (busy || !item) return false;
    setBusy(true);
    try {
      const result = await api<Detail>('action', { project, id }, { ...action, version: item.count });
      setDetail(result);
      if (action.type === 'state') {
        const shelf = onShelf(route.shelf, result) ? route.shelf : shelfFor(result);
        setBoard(
          (b) =>
            b && {
              ...b,
              entries: b.entries.map((e) => (e.id === result.id ? { ...e, state: result.state } : e)),
            },
        );
        changeRoute(
          { shelf, id, tab: result.state === 'checking' || result.state === 'resolved' ? 'verify' : 'locate' },
          true,
        );
        if (result.state === 'checking') setSample('');
      }
      toast(action.type === 'note' ? '排查记录已保存' : '已更新为「' + stageNames[result.state] + '」');
      refresh();
      return true;
    } catch (err) {
      toast(readable(err), 'error');
      refresh();
      return false;
    } finally {
      setBusy(false);
    }
  }
  async function scan() {
    if (busy) return;
    setBusy(true);
    try {
      await api('refresh', { project }, {});
      toast('源码索引已更新');
      refresh();
    } catch (e) {
      toast(readable(e), 'error');
    } finally {
      setBusy(false);
    }
  }
  if (dock && !route.project && !incoming)
    return (
      <div className="boot">
        <img src="./mark.svg" alt="" />
        <strong>{error || '请先在 DSH 中选择项目或创建项目会话。'}</strong>
        <button onClick={() => location.reload()}>重试</button>
      </div>
    );
  if (!board || project !== route.project)
    return (
      <div className="boot">
        <img src="./mark.svg" alt="" />
        <strong>{error || '正在打开工作台…'}</strong>
        {error && (
          <div className="buttons">
            <button onClick={refresh}>重试</button>
            <button onClick={() => switchProject('')}>打开默认项目</button>
          </div>
        )}
      </div>
    );
  const p = board.project;
  const tools: ProjectTools = {
    board,
    toast,
    compose,
    refresh,
    issue: goto,
    studio: studio.data || {
      host: { connected: false, reason: studio.error || '正在检查宿主服务…' },
      autoInject: false,
      work: [],
      rules: [],
      warnings: [],
    },
    work: (id = '') => screen('team', id),
    architecture: (file = '') => screen('architecture', '', file),
    agentRules: () => {
      openDrawer(false);
      setSpecial('rules');
    },
    connect: () => dialog('connect'),
    mcp: () => {
      openDrawer(false);
      setSpecial('mcp');
    },
  };
  const activeTasks = tools.studio.work.filter((w) => !['stopped', 'accepted'].includes(w.state));
  const docs: Documents = {
    ...tools,
    record: route.work,
    library: library.data || { threads: [], requirements: [], groups: [], canSync: false, canChat: false },
    viewThread: (id) => screen('threads', id),
    viewDoc: (id) => screen('specs', id),
  };
  const linkedWork = tools.studio.work.find((w) => w.tickets.includes(id) && w.state !== 'stopped');
  const dsh: DshNavigation & Documents = {
    ...docs,
    session: route.chat,
    original: sessionStorage.getItem('tw-source:' + project) || '',
    choose: (chat) => changeRoute({ chat, screen: 'dsh' }),
    workspace: (next, chat = '') => {
      close();
      openDrawer(false);
      composeIntent(undefined);
      setSpecial(undefined);
      setDetail(undefined);
      mobile(false);
      localStorage.setItem('traceway-project', next);
      changeRoute({
        project: next,
        screen: 'dsh',
        chat,
        id: '',
        work: '',
        source: '',
        shelf: 'inbox',
        tab: 'locate',
      });
      refresh();
    },
  };
  return (
    <DshProvider key={project} props={dsh} active={route.screen === 'dsh'}>
      <div
        className={[
          'shell',
          dock ? 'engineering-dock' : '',
          compact ? 'compact' : '',
          drawer ? 'drawer' : '',
          mobileDetail && item ? 'mobile-detail' : '',
        ].join(' ')}
      >
        {drawer && <button className="scrim" onClick={() => openDrawer(false)} aria-label="关闭导航" />}
        <aside className="sidebar">
          <div className="brand">
            <img src="./mark.svg" alt="" />
            <strong>Traceway</strong>
            <span>寻迹</span>
          </div>
          <button className="project" onClick={() => dialog('projects')} title="切换项目">
            <span className="project-avatar">{p.demo ? <Store /> : <Folder />}</span>
            <strong>{p.title}</strong>
            {p.demo ? <small>演练</small> : p.nativeId ? <small>DSH</small> : null}
            <ChevronsUpDown />
          </button>
          <div className="nav-heading">AI 工作区</div>
          <nav aria-label="AI 工作区">
            {board.dsh && (
              <button aria-current={route.screen === 'dsh'} onClick={() => screen('dsh')}>
                <DshIcon />
                DSH 项目<span className="native-count">{board.projects.filter((p) => p.nativeId).length}</span>
              </button>
            )}
            <button aria-current={route.screen === 'home'} onClick={() => screen('home')}>
              <Sparkles />
              AI 工作台
            </button>
            {desktopService && (
              <button aria-current={route.screen === 'engineering'} onClick={() => screen('engineering')}>
                <ListFilter />
                工程台
              </button>
            )}
            <button
              aria-current={route.screen === 'threads'}
              onClick={() => docs.viewThread('')}
              aria-label="会话整理"
            >
              <MessagesSquare />
              会话整理<span>{docs.library.threads.filter((t) => !t.archived).length || ''}</span>
            </button>
            <button
              aria-current={route.screen === 'specs'}
              onClick={() => docs.viewDoc('')}
              aria-label="需求工坊"
            >
              <NotebookText />
              需求工坊<span>{docs.library.requirements.length || ''}</span>
            </button>
            <button aria-current={route.screen === 'team'} aria-label="协作任务" onClick={() => tools.work()}>
              <Workflow />
              协作任务<span>{activeTasks.length || ''}</span>
            </button>
            <button aria-current={route.screen === 'architecture'} onClick={() => tools.architecture()}>
              <GitFork />
              项目架构
            </button>
            <button onClick={tools.agentRules}>
              <BookOpenCheck />
              Agent 规则
            </button>
          </nav>
          <div className="nav-heading">问题管理</div>
          <nav aria-label="问题管理">
            {shelves.map(([s, name, Icon]) => (
              <button
                key={s}
                aria-label={name}
                aria-current={inbox && route.shelf === s}
                onClick={() => chooseShelf(s)}
              >
                <Icon />
                {name}
                <span>{entries.filter((e) => onShelf(s, e)).length}</span>
              </button>
            ))}
          </nav>
          <div className="nav-heading">项目工具</div>
          <nav aria-label="项目工具">
            <button aria-current={route.screen === 'utilities'} onClick={() => screen('utilities')}>
              <Wrench />
              开发工具箱
            </button>
            <button aria-current={route.screen === 'map'} onClick={toggleMap}>
              <Waypoints />
              问题地图
            </button>
            <button onClick={() => dialog('lookup')}>
              <FileSearch />
              源码检索
            </button>
            <button aria-label="定位规则" onClick={() => dialog('rules')}>
              <Zap />
              定位规则<span>{board.rules.length || ''}</span>
            </button>
            <button onClick={() => dialog('connect')}>
              <Puzzle />
              接入管理
            </button>
            <button onClick={tools.mcp}>
              <PlugZap />
              连接 AI 工具
            </button>
            {p.demo && (
              <button onClick={() => dialog('lab')}>
                <FlaskConical />
                演练场
                <ChevronRight className="end-icon" />
              </button>
            )}
          </nav>
          <div className="sidebar-space" />
          <button className="project-index" onClick={() => dialog('connect')}>
            <div>
              <span className={'dot' + (!online ? ' inactive' : '')} />
              {online ? '本机服务在线' : '正在重连'}
              <span className="spacer" />
              <Network />
            </div>
            <small>
              {p.files} 个源文件 <i>·</i> {p.routes} 条路由
            </small>
            <small className="coverage-line">
              {p.activePages.length
                ? p.activePages.length + ' 个采集页面在线'
                : board.dsh
                  ? 'DSH 已接入'
                  : p.demo
                    ? '本地演练环境'
                    : '暂无在线采集页面'}
            </small>
          </button>
          <button className="hotkeys" onClick={() => dialog('shortcuts')}>
            <Keyboard />
            快捷键 <kbd>?</kbd>
          </button>
        </aside>
        <section className="workspace">
          <header className="topbar">
            {dock && dockProject.current && route.screen !== 'engineering' && (
              <button
                aria-label="返回聊天工具"
                onClick={() => {
                  close();
                  setSpecial(undefined);
                  composeIntent(undefined);
                  openDrawer(false);
                  changeRoute(
                    {
                      project: dockProject.current,
                      chat: pendingSession.current,
                      screen: 'engineering',
                      id: '',
                      work: '',
                      source: '',
                    },
                    true,
                  );
                }}
              >
                <ArrowRight style={{ transform: 'rotate(180deg)' }} />
                返回聊天工具
              </button>
            )}
            <button
              aria-label="切换导航"
              className="icon panel-toggle"
              onClick={() => {
                if (window.innerWidth <= 1050) openDrawer(!drawer);
                else collapse(!compact);
              }}
            >
              <PanelLeft />
            </button>
            <i className="v-line" />
            <strong className="board-name">
              {inbox
                ? shelves.find((s) => s[0] === route.shelf)?.[1]
                : {
                    dsh: 'DSH 项目与会话',
                    home: 'AI 工作台',
                    architecture: '项目架构',
                    team: '协作任务',
                    map: '问题地图',
                    inbox: '问题收件箱',
                    threads: '会话整理',
                    specs: '需求工坊',
                    utilities: '开发工具箱',
                    engineering: '工程台',
                  }[route.screen]}
            </strong>
            {inbox && <span className="total">{entries.filter((e) => onShelf(route.shelf, e)).length}</span>}
            <span className="spacer" />
            {board.dsh && route.screen !== 'dsh' && route.chat && (
              <button className="text-subtle return-dsh" onClick={() => screen('dsh')}>
                <DshIcon />
                回到 DSH 对话
              </button>
            )}
            {p.demo && (
              <button className="text-subtle connect-top" onClick={() => dialog('add')}>
                <FolderPlus />
                接入我的项目
              </button>
            )}
            <button className="quick" onClick={() => dialog('palette')} title="快速查找">
              <Search />
              <span>快速查找</span>
              <kbd>Ctrl K</kbd>
            </button>
            <button
              className="icon theme"
              aria-label={dark ? '浅色模式' : '深色模式'}
              title="切换外观"
              onClick={() => theme(!dark)}
            >
              {dark ? <Sun /> : <Moon />}
            </button>
            <i className="v-line" />
            {inbox ? (
              <button className="primary add" onClick={() => dialog('capture')}>
                <Plus />
                录入问题
              </button>
            ) : (
              <button className="primary add" onClick={() => compose()}>
                <Bot />
                新建任务
              </button>
            )}
          </header>
          {(!online || error) && (
            <div className="disconnect" role="alert">
              <CloudOff />
              {error || '本机服务暂时离线，自动重连中。当前显示的是上次同步的现场。'}
              <button onClick={refresh}>重试</button>
            </div>
          )}
          {route.screen === 'engineering' && desktopService ? (
            <Engineering
              key={project}
              {...tools}
              dock={dock}
              session={route.chat || pendingSession.current}
              openDoc={docs.viewDoc}
            />
          ) : route.screen === 'dsh' ? (
            <DshRoom {...dsh} />
          ) : route.screen === 'home' ? (
            <Home
              key={project}
              {...tools}
              inbox={() => chooseShelf('inbox')}
              capture={() => dialog('capture')}
              map={toggleMap}
              draft={writeIdea}
            />
          ) : route.screen === 'threads' ? (
            <Conversations {...docs} key={project} />
          ) : route.screen === 'specs' ? (
            <Workshop {...docs} key={project} />
          ) : route.screen === 'utilities' ? (
            <Toolbox {...tools} key={project} />
          ) : route.screen === 'architecture' ? (
            <Architecture key={project + route.source} {...tools} start={route.source} />
          ) : route.screen === 'team' ? (
            <WorkRoom key={project} {...tools} id={route.work} />
          ) : route.screen === 'map' ? (
            <ProblemMap entries={entries} open={goto} back={toggleMap} />
          ) : (
            <div className="split">
              <section className="queue" aria-label="问题列表">
                <div className="queue-actions">
                  <div className="query">
                    <Search />
                    <input
                      type="search"
                      ref={query}
                      placeholder="搜索问题、接口或文件"
                      aria-label="搜索问题、接口或文件"
                      value={q}
                      onChange={(e) => {
                        search(e.target.value);
                        setSample('');
                      }}
                    />
                    {!q && <kbd>/</kbd>}
                  </div>
                  <div className="tools" ref={filterMenu}>
                    <button
                      className={'text-subtle' + (kind || level ? ' active' : '')}
                      aria-expanded={filters}
                      onClick={() => toggleFilters(!filters)}
                    >
                      <ListFilter />
                      {[kind && kindNames[kind as Kind], level].filter(Boolean).join(' · ') || '筛选'}
                      <ChevronDown />
                    </button>
                    {filtered && (
                      <button className="icon tiny" aria-label="清除筛选" onClick={resetFilters}>
                        <X />
                      </button>
                    )}
                    <span className="spacer" />
                    <label className="sorting">
                      <ArrowDownWideNarrow />
                      <select aria-label="排序方式" value={sort} onChange={(e) => order(e.target.value)}>
                        <option value="priority">优先级</option>
                        <option value="last">最近发生</option>
                        <option value="count">发生次数</option>
                      </select>
                      <ChevronDown />
                    </label>
                    {filters && (
                      <div className="menu filter-panel">
                        <strong>问题类型</strong>
                        <div className="filter-options">
                          {[['', '全部类型'], ...kinds.map((k) => [k, kindNames[k]])].map(([value, label]) => (
                            <button
                              key={value}
                              aria-pressed={kind === value}
                              onClick={() => {
                                setKind(value || '');
                                setSample('');
                              }}
                            >
                              {label}
                            </button>
                          ))}
                        </div>
                        <strong>优先级</strong>
                        <div className="filter-options">
                          {['', 'P0', 'P1', 'P2', 'P3'].map((l) => (
                            <button
                              key={l}
                              aria-pressed={l === level}
                              onClick={() => {
                                setLevel(l);
                                setSample('');
                              }}
                            >
                              {l || '全部'}
                            </button>
                          ))}
                        </div>
                        <div className="buttons">
                          <button className="text-subtle" onClick={resetFilters}>
                            重置
                          </button>
                          <button className="primary" onClick={() => toggleFilters(false)}>
                            查看 {rows.length} 条
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
                <div className="ticket-list">
                  {rows.map((e) => (
                    <TicketRow
                      key={e.id}
                      entry={e}
                      active={e.id === id}
                      click={() => goto(e.id, false, false)}
                    />
                  ))}
                  {!rows.length && (
                    <Blank filtered={filtered} reset={resetFilters} show={dialog} demo={p.demo} />
                  )}
                </div>
                <div className="queue-footer">
                  <span>{rows.length} 个问题</span>
                  <span className="spacer" />
                  <kbd>↑</kbd>
                  <kbd>↓</kbd> 切换
                </div>
              </section>
              {item ? (
                <Inspector
                  board={board}
                  detail={item}
                  tab={route.tab}
                  setTab={setTab}
                  toast={toast}
                  leave={() => mobile(false)}
                  open={goto}
                  mutate={mutate}
                  busy={busy}
                  sample={setSample}
                  rescan={scan}
                  lab={(fixed) => show({ name: 'lab', fixed })}
                  newRule={() => show({ name: 'rule', useCurrent: true })}
                  lookup={() => show({ name: 'lookup', useCurrent: true })}
                  showBrief={() => dialog('brief')}
                  toAI={forIssue}
                  architecture={() => tools.architecture(item.locations[item.startAt]?.file)}
                  linked={linkedWork ? { id: linkedWork.id, open: () => tools.work(linkedWork.id) } : undefined}
                />
              ) : id ? (
                <div className="boot">
                  {detailError || '正在关联证据…'}
                  {detailError && <button onClick={refresh}>重试</button>}
                </div>
              ) : (
                <div className="blank-main">
                  <div className="orbit">
                    <Waypoints />
                  </div>
                  <h2>
                    {filtered
                      ? '换个关键词试试'
                      : route.shelf !== 'inbox' || entries.length
                        ? '这里还没有问题'
                        : '从第一次复现开始'}
                  </h2>
                  <p>
                    {filtered
                      ? '搜索支持接口路径、状态码、文件、编号和错误内容。'
                      : '可以直接粘贴调用堆栈，也可以在目标网站开启扩展，记录报错前的页面操作。'}
                  </p>
                  <div className="buttons">
                    {filtered ? (
                      <button onClick={resetFilters}>清除筛选</button>
                    ) : (
                      <>
                        <button onClick={() => dialog('connect')}>
                          <Puzzle />
                          接入管理
                        </button>
                        <button className="primary" onClick={() => dialog('capture')}>
                          <Plus />
                          录入问题
                        </button>
                      </>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </section>
        {intent && <Compose {...tools} seed={intent} close={() => composeIntent(undefined)} />}
        {!!connecting && (
          <Modal title="接入当前 DSH 项目" close={() => attach('')} busy={busy}>
            <div className="form-stack">
              <p>
                该会话的目录尚未接入寻迹。接入后会建立只读源码索引，聊天中的问题、需求和任务引用会按此项目解析。
              </p>
              <pre>{connecting}</pre>
              <div className="buttons">
                <button disabled={busy} onClick={() => attach('')}>
                  暂不接入
                </button>
                <button
                  className="primary"
                  disabled={busy}
                  onClick={() => {
                    setBusy(true);
                    void api<{ id: string }>('project', {}, { root: connecting })
                      .then((v) => {
                        attach('');
                        sessionStorage.setItem('tw-source:' + v.id, pendingSession.current);
                        dsh.workspace(v.id, pendingSession.current);
                      })
                      .catch((e) => {
                        attach('');
                        toast(readable(e), 'error');
                      })
                      .finally(() => setBusy(false));
                  }}
                >
                  接入此项目
                </button>
              </div>
            </div>
          </Modal>
        )}
        {idea !== undefined && <NewDocument {...docs} seed={idea} close={() => writeIdea(undefined)} />}
        {special === 'rules' && <Guidelines {...tools} close={() => setSpecial(undefined)} />}
        {special === 'mcp' && <Integration {...tools} close={() => setSpecial(undefined)} />}
        {modal &&
          (modal.name === 'palette' || modal.name === 'projects' ? (
            <Palette
              board={board}
              docs={docs}
              jump={(next) => screen(next)}
              close={close}
              projects={modal.name === 'projects'}
              go={(id, p) => (p ? switchProject(p) : goto(id))}
              show={show}
            />
          ) : (
            <Dialogs
              key={modal.name}
              current={modal}
              board={board}
              detail={item}
              close={close}
              show={show}
              switchProject={switchProject}
              ticket={goto}
              changed={refresh}
              toast={toast}
            />
          ))}
        {notice && (
          <div role="status" className={'toast ' + notice.type}>
            {notice.type === 'error' ? <AlertCircle /> : <CheckCircle2 />}
            {notice.text}
          </div>
        )}
      </div>
    </DshProvider>
  );
}
function Blank({
  filtered,
  reset,
  show,
  demo,
}: {
  filtered: boolean;
  reset: () => void;
  show: (name: DialogName) => void;
  demo: boolean;
}) {
  return (
    <div className="empty-list">
      <Inbox />
      <b>{filtered ? '没有匹配的问题' : '列表为空'}</b>
      {filtered ? (
        <button className="link" onClick={reset}>
          清除筛选
        </button>
      ) : (
        <button className="link" onClick={() => show(demo ? 'lab' : 'capture')}>
          {demo ? '打开演练场' : '录入问题'}
          <ArrowRight />
        </button>
      )}
    </div>
  );
}
createRoot(document.getElementById('root')!).render(<App />);
