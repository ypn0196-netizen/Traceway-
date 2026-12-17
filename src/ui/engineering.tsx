import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  CheckCircle2,
  ChevronRight,
  CircleAlert,
  Clock3,
  Folder,
  History,
  Layers3,
  LoaderCircle,
  NotebookPen,
  Play,
  RefreshCw,
  Search,
  Settings2,
  Square,
  TriangleAlert,
} from 'lucide-react';
import {
  toolLabels,
  type EngineeringState,
  type Fields,
  type ProfileChoice,
  type Report,
  type ToolId,
} from '../shared/engineering';
import { api, copy, FormError, Modal, readable, useAction, when } from './common';
import { ChatDraft, Outputs } from './engineering-results';
import type { ProjectTools } from './ai-compose';
import { catalog, groups, labels, type Page } from './engineering-catalog';
import { EngineeringFields } from './engineering-fields';
import { workNames } from '../shared/work';
import type { SearchHit } from '../shared/model';
import './engineering.css';

type Props = ProjectTools & { dock: boolean; session: string; openDoc: (id: string) => void };
type Detail = Report & { directory: string };
const params = new URLSearchParams(location.search);
const toolParam = params.get('tool') || '';
const first: Page =
  toolParam === 'history' ? 'history' : Object.hasOwn(catalog, toolParam) ? (toolParam as ToolId) : 'all';
const reportParam = params.get('report') || '';
const seq = Number(params.get('seq')) || 0;
const statusColor = (s: string) =>
  s === 'done' ? 'ok' : s === 'running' ? 'busy' : s === 'failed' ? 'bad' : 'note';
function iconFor(r: Report) {
  const Icon =
    r.status === 'running'
      ? LoaderCircle
      : r.status === 'done'
        ? CheckCircle2
        : r.status === 'failed'
          ? CircleAlert
          : TriangleAlert;
  return <Icon className={r.status === 'running' ? 'en-spin' : ''} size={15} />;
}
function runStatus(r: Report) {
  if (r.verification === 'stale')
    return (
      <span className="en-status note">
        <TriangleAlert size={15} />
        结果已过期
      </span>
    );
  return (
    <span className={'en-status ' + statusColor(r.status)}>
      {iconFor(r)} {labels[r.status]}
    </span>
  );
}
function formatNumber(n: number) {
  return n.toLocaleString('zh-CN');
}
function cleanFields(
  target?: EngineeringState['targets'][number],
  page: Page = 'all',
  state?: EngineeringState,
) {
  const vals: Fields = page === 'all' || page === 'history' ? {} : { ...catalog[page].initial };
  if (page === 'settings' && state) {
    for (const [k, v] of Object.entries(state.settings))
      if (typeof v === 'boolean' || typeof v === 'string') vals[k] = v;
    const authorized = Object.keys(state.settings.approvals)[0]?.split('|')[0];
    target = state.targets.find((t) => t.path === authorized) || target;
  }
  vals.target = target?.path || '.';
  if (page === 'verify' || page === 'settings')
    vals.script =
      target?.checks.find((c) => c.id === (state?.settings.preferredCheck || 'test'))?.id ||
      target?.checks[0]?.id ||
      '';
  return vals;
}
function Trace({ report: r }: { report: Report }) {
  const nodes = r.nodes || [],
    edges = r.edges || [];
  if (!nodes.length) return null;
  const cols = Math.min(3, nodes.length),
    height = Math.ceil(nodes.length / cols) * 92 + 25;
  const pos = (i: number) => ({ x: 14 + (i % cols) * 211, y: 12 + Math.floor(i / cols) * 92 });
  const ids = new Map(nodes.map((n, i) => [n.id, pos(i)]));
  return (
    <details className="en-diagram" open>
      <summary>关系预览 · {nodes.length} 个节点</summary>
      <div>
        <svg
          role="img"
          aria-label="项目关系图"
          viewBox={'0 0 ' + (cols * 211 + 8) + ' ' + height}
          width={cols * 211 + 8}
          height={height}
        >
          <defs>
            <marker id="en-arrow" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto">
              <path d="M0 0 L6 3 L0 6Z" fill="var(--accent)" />
            </marker>
          </defs>
          {edges.map((e, i) => {
            const a = ids.get(e.a)!,
              b = ids.get(e.b)!;
            const same = a.y === b.y;
            const end = b.y + (a.y <= b.y ? 0 : 46);
            const start = a.y + (a.y < b.y ? 46 : 0);
            const d = same
              ? 'M' +
                (a.x + 90) +
                ' ' +
                (a.y + 46) +
                ' Q' +
                ((a.x + b.x) / 2 + 90) +
                ' ' +
                (a.y + 92) +
                ' ' +
                (b.x + 90) +
                ' ' +
                (b.y + 46)
              : 'M' +
                (a.x + 90) +
                ' ' +
                start +
                ' C' +
                (a.x + 90) +
                ' ' +
                (start + end) / 2 +
                ' ' +
                (b.x + 90) +
                ' ' +
                (start + end) / 2 +
                ' ' +
                (b.x + 90) +
                ' ' +
                end;
            return (
              <path
                key={i}
                d={d}
                fill="none"
                stroke="var(--accent)"
                opacity=".65"
                strokeWidth="1.4"
                markerEnd="url(#en-arrow)"
              >
                <title>{e.label}</title>
              </path>
            );
          })}
          {nodes.map((n, i) => {
            const p = pos(i);
            return (
              <g key={n.id} transform={'translate(' + p.x + ' ' + p.y + ')'}>
                <rect width="180" height="46" rx="8" fill="var(--surface)" stroke="var(--focus-border)" />
                <text x="10" y="17" fill="var(--accent)" fontSize="10">
                  {n.id}
                </text>
                <text x="10" y="34" fill="var(--text)" fontSize="12">
                  {n.label.length > 22 ? '…' + n.label.slice(-21) : n.label}
                </text>
                <title>{n.label}</title>
              </g>
            );
          })}
        </svg>
      </div>
    </details>
  );
}
function FormFiles({ project, add }: { project: string; add: (file: string) => void }) {
  const [q, query] = useState(''),
    [list, show] = useState<SearchHit[]>([]);
  useEffect(() => {
    if (q.trim().length < 2) {
      show([]);
      return;
    }
    const ctrl = new AbortController(),
      t = setTimeout(() => {
        void api<SearchHit[]>('lookup', { project, q: q.trim() }, undefined, ctrl.signal)
          .then((v) => {
            if (!ctrl.signal.aborted) show(v.slice(0, 8));
          })
          .catch(() => {});
      }, 200);
    return () => {
      ctrl.abort();
      clearTimeout(t);
    };
  }, [project, q]);
  return (
    <div className="en-filesearch">
      <label className="en-field">
        <span>搜索并引用源码</span>
        <input
          aria-label="搜索并引用源码"
          value={q}
          onChange={(e) => query(e.target.value)}
          placeholder="输入文件名、接口或方法名"
        />
      </label>
      {list.map((row, i) => (
        <button
          type="button"
          className="en-flat"
          key={i}
          onClick={() => {
            add(row.file + ':' + row.line);
            query('');
          }}
        >
          + {row.file}:{row.line}
        </button>
      ))}
    </div>
  );
}
function FromComposer({
  session,
  tool,
  fields,
  set,
  toast,
}: {
  session: string;
  tool: ToolId;
  fields: Fields;
  set: (fields: Fields) => void;
  toast: ProjectTools['toast'];
}) {
  const [request, wait] = useState('');
  const dest =
    tool === 'teamwork' && String(fields.goal || '').trim()
      ? 'material'
      : tool === 'logs' || tool === 'prd'
        ? 'value'
        : 'goal';
  const limit = dest === 'value' ? 18000 : dest === 'material' ? 9000 : tool === 'teamwork' ? 2400 : 2000;
  const previous = String(fields[dest] || '');
  useEffect(() => {
    if (!request) return;
    function read(e: MessageEvent) {
      if (
        e.source !== window.parent ||
        e.origin !== location.origin ||
        e.data?.type !== 'traceway:draft' ||
        e.data?.session !== session ||
        e.data?.request !== request
      )
        return;
      wait('');
      const text = e.data.text;
      if (typeof text !== 'string') {
        toast('当前对话暂时无法读取草稿，请手动粘贴。', 'error');
        return;
      }
      if (!text) {
        toast('输入框里没有未发送的文字。');
        return;
      }
      if (previous.trim() === text || previous.endsWith('\n' + text)) {
        toast('已包含相同内容。');
        return;
      }
      const next = [previous.trimEnd(), text].filter(Boolean).join('\n');
      if (next.length > limit) {
        toast('合并后超过 ' + limit + ' 字符，请精简后再引用。', 'error');
        return;
      }
      set({ [dest]: next });
      toast('已带入输入框文字，原草稿保持不变。');
    }
    window.addEventListener('message', read);
    const timer = setTimeout(() => {
      wait('');
      toast('未能读取当前草稿，请手动粘贴。', 'error');
    }, 4000);
    return () => {
      window.removeEventListener('message', read);
      clearTimeout(timer);
    };
  }, [request, session, previous, dest]);
  if (
    !session ||
    window.parent === window ||
    !['teamwork', 'prompt', 'compare', 'handoff', 'prd', 'logs'].includes(tool)
  )
    return null;
  if (dest === 'value' && fields.source !== 'paste') return null;
  function requestDraft() {
    const id = crypto.randomUUID();
    wait(id);
    window.parent.postMessage({ type: 'traceway:read-draft', session, request: id }, location.origin);
  }
  return (
    <button
      className="en-flat"
      disabled={!!request}
      onClick={requestDraft}
      title="只取当前未发送的文字，不读取附件或其他会话"
    >
      {request
        ? '正在读取…'
        : dest === 'material'
          ? '草稿作为补充材料'
          : previous
            ? '追加输入框文字'
            : '用输入框文字'}
    </button>
  );
}
export function Engineering(props: Props) {
  const { dock, toast, session, board, studio } = props,
    project = board.project.id;
  const [page, open] = useState<Page>(dock ? first : 'all'),
    [form, setForm] = useState<Fields>({}),
    [loaded, load] = useState<EngineeringState>(),
    [err, fail] = useState(''),
    [models, choices] = useState<ProfileChoice[]>([]);
  const [active, selectRun] = useState(''),
    [result, show] = useState<Detail>(),
    [q, query] = useState(''),
    [zoom, magnify] = useState(''),
    [confirm, approve] = useState<Fields>(),
    [pendingRule, propose] = useState<{ label: string; rule: string }>();
  const [refresh, bump] = useState(0),
    [busyRead, reading] = useState(false),
    [reportError, setReportError] = useState(''),
    [retryAttempt, retryResult] = useState(0);
  const [activityFilter, filter] = useState<'all' | 'running' | 'attention'>('all'),
    [historyQuery, findRun] = useState(''),
    [mine, mineOnly] = useState(false);
  // A preview belongs to its original request, never to whatever fields happen
  // to be selected after a package refresh or a visit to another tool.
  const previews = useRef(new Map<string, Fields>());
  const [spent, rememberSpent] = useState(new Set<string>());

  const [showError, displayError] = useState(false);
  const pendingRequest = useRef('');
  const content = useRef<HTMLElement>(null),
    action = useAction(),
    initial = useRef(false);
  const update = () => bump((n) => n + 1);
  function notifyParent(type: string, fields: Record<string, string | number> = {}) {
    if (dock && session && window.parent !== window)
      window.parent.postMessage({ type: 'traceway:' + type, session, ...fields }, location.origin);
  }
  const runAction = (callback: () => Promise<unknown>) => {
    displayError(true);
    return action.run(callback);
  };
  const set = (fields: Fields) => setForm((prev) => ({ ...prev, ...fields }));
  const changes = loaded?.changes.find((c) => (!session || c.session === session) && (!seq || seq === c.seq));
  const selected = loaded?.targets.find((t) => t.path === form.target);
  const matching = (state: EngineeringState) => {
    const recent = state.changes.find((v) => (!session || v.session === session) && (!seq || v.seq === seq));
    const counts = (p: string) =>
      recent?.files.filter((v) => p === '.' || v.path.startsWith(p + '/')).length || 0;
    return [...state.targets].sort(
      (a, b) =>
        counts(b.path) - counts(a.path) ||
        (counts(a.path) ? b.path.length - a.path.length : a.path.length - b.path.length),
    )[0];
  };
  const go = (p: Page, s = loaded) => {
    pendingRequest.current = '';
    displayError(false);
    setReportError('');
    if (p === 'history' && initial.current && loaded) update();
    if (p !== 'history' && p !== 'all') notifyParent('tool-used', { tool: p });
    setForm({
      ...cleanFields(s ? matching(s) : undefined, p, s),
      ...(p === 'review' &&
      s?.changes.some((t) => (!session || session === t.session) && (!seq || seq === t.seq))
        ? { scope: 'turn' }
        : {}),
    });
    open(p);
    query('');
    selectRun('');
    show(undefined);
    fail('');
    approve(undefined);
    propose(undefined);
    content.current?.scrollTo(0, 0);
  };
  const latest = loaded?.recent.filter((r) => r.status === 'running') || [];
  const pick = (r: Report) => {
    displayError(false);
    setReportError('');
    show(undefined);
    selectRun(r.id);
    fail('');
    content.current?.scrollTo(0, 0);
  };
  useEffect(() => {
    const ctrl = new AbortController();
    reading(true);
    void api<EngineeringState>('engineering/state', { project }, undefined, ctrl.signal)
      .then((state) => {
        if (ctrl.signal.aborted) return;
        load(state);
        fail('');
        if (!initial.current) {
          initial.current = true;
          go(dock ? first : 'all', state);
          if (dock && reportParam) {
            const report = state.recent.find(
              (r) =>
                r.id === reportParam &&
                (r.originSession || r.session) === session &&
                (!seq || r.turnSeq === seq),
            );
            if (report) pick(report);
            else {
              open('history');
              setReportError('这轮报告已不在当前会话的最近记录中，请从列表重新选择。');
            }
          }
        }
      })
      .catch((e) => {
        if (!ctrl.signal.aborted) fail(readable(e));
      })
      .finally(() => {
        if (!ctrl.signal.aborted) reading(false);
      });
    return () => ctrl.abort();
  }, [project, refresh]);
  useEffect(() => {
    if (page !== 'activity' && (!latest.length || !!active)) return;
    const timer = setInterval(
      () => {
        if (!document.hidden) update();
      },
      page === 'activity' ? 12000 : 4600,
    );
    return () => clearInterval(timer);
  }, [!!active, page, latest.length]);
  useEffect(() => {
    if (!active) return;
    const ctrl = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const read = async () => {
      try {
        const data = await api<Detail>('engineering/result', { project, id: active }, undefined, ctrl.signal);
        if (ctrl.signal.aborted) return;
        show(data);
        setReportError('');
        if (
          dock &&
          ['verify', 'review', 'journey', 'packages'].includes(data.tool) &&
          (data.originSession || data.session) === session &&
          data.turnSeq &&
          data.status !== 'running'
        )
          notifyParent('report-changed', { seq: data.turnSeq });
        if (data.status === 'running') timer = setTimeout(read, 700);
        else update();
      } catch (e) {
        if (!ctrl.signal.aborted) setReportError(readable(e));
      }
    };
    void read();
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [project, active, retryAttempt]);
  useEffect(() => {
    if (!loaded?.canRoute || !['settings', 'review', 'compare', 'teamwork'].includes(page) || models.length)
      return;
    const ctrl = new AbortController();
    void api<ProfileChoice[]>('engineering/models', { project }, undefined, ctrl.signal)
      .then((v) => {
        if (!ctrl.signal.aborted) choices(v);
      })
      .catch((e) => {
        if (!ctrl.signal.aborted) fail('模型目录不可用 · ' + readable(e));
      });
    return () => ctrl.abort();
  }, [page, loaded?.canRoute, project]);
  const recent = loaded?.recent || [];
  const visibleHistory = recent.filter((r) => {
    if (mine && session && (r.originSession || r.session) !== session) return false;
    if (activityFilter === 'running' && r.status !== 'running') return false;
    if (
      activityFilter === 'attention' &&
      !['attention', 'failed', 'cancelled'].includes(r.status) &&
      r.verification !== 'stale'
    )
      return false;
    return [r.title, r.target, r.text, r.source, labels[r.status], toolLabels[r.tool], r.model]
      .join(' ')
      .toLowerCase()
      .includes(historyQuery.toLowerCase().trim());
  });
  const recentlyUsed = Array.from(new Set(recent.map((r) => r.tool)))
    .filter((k) => Object.hasOwn(catalog, k))
    .slice(0, 5);
  const state = loaded,
    tool = page === 'history' || page === 'all' ? null : page,
    meta = tool ? catalog[tool] : undefined;
  const submit = async (fields: Fields) => {
    if (!tool) return;
    if (['settings', 'habits', 'memory'].includes(tool)) {
      await configure({
        ...fields,
        action: tool === 'settings' ? 'settings' : tool === 'habits' ? 'feedback' : 'decision',
      });
      set({ text: '', body: '', title: '', source: '', trust: false });
      return;
    }
    if (tool === 'activity') {
      update();
      return;
    }
    const request = crypto.randomUUID();
    pendingRequest.current = request;
    const info = await api<Report>('engineering/run', { project }, { tool, fields, request, confirm: true });
    if (pendingRequest.current !== request) return;
    // Keep only bounded, in-memory rerun parameters. Avoid retaining imported
    // database rows, logs, invoices or other confidential material in history.
    if (!['mask', 'logs', 'community'].includes(tool)) {
      const cache = previews.current;
      cache.set(info.id, { ...fields });
      if (cache.size > 12) cache.delete(cache.keys().next().value!);
    }
    if (fields.dispatch === true && result) rememberSpent((prev) => new Set([...prev, result.id]));
    pick(info);
    update();
    notifyParent('tool-used', { tool });
    if (info.turnSeq) notifyParent('report-changed', { seq: info.turnSeq });
  };
  const configure = async (fields: Fields) => {
    await api('engineering/configure', { project }, { fields, confirm: true });
    toast('已保存在当前项目');
    propose(undefined);
    update();
  };
  const prepare = (extra: Fields = {}, snapshot?: Fields) => {
    if (!tool) return;
    const fields: Fields = snapshot
      ? { ...snapshot, ...extra }
      : {
          ...form,
          session,
          seq,
          signature: selected?.signature || '',
          hash: selected?.checks.find((c) => c.id === form.script)?.hash || '',
          ...extra,
        };
    if (
      ['verify', 'compare', 'journey', 'load', 'settings'].includes(tool) ||
      fields.dispatch ||
      fields.ai ||
      fields.online ||
      fields.copy ||
      fields.source === 'postgres' ||
      fields.source === 'remote' ||
      ['notion', 'feishu'].includes(String(fields.source)) ||
      (tool === 'community' && fields.platform !== 'paste') ||
      fields.location === 'downloads' ||
      fields.import
    )
      approve(fields);
    else void runAction(() => submit(fields));
  };
  const openDoc = (id: string) => {
    props.openDoc(id);
  };
  const previewSet = result ? previews.current.get(result.id) : undefined;
  const fromThisForm =
    !!result && result.tool === page && !!previewSet && (previewSet.session || '') === session;
  const pendingPlan =
    !!result && result.tool === 'teamwork' && result.proposed === 'confirm-team' && result.status === 'done';
  const validPlan = !!result && !spent.has(result.id) && Date.now() - result.started < 30 * 60 * 1000;
  const planFields =
    previewSet && previewSet.session === session && previewSet.dispatch !== true ? previewSet : undefined;
  const dispatch = () => {
    if (
      !result ||
      !validPlan ||
      !pendingPlan ||
      !planFields ||
      !result.version ||
      !state?.canGuard ||
      !state.host
    )
      return;
    open('teamwork');
    setForm(planFields);
    approve({ ...planFields, dispatch: true, planHash: result.version });
  };
  const redo = (r: Report) => {
    if (fromThisForm) {
      selectRun('');
      show(undefined);
      content.current?.scrollTo(0, 0);
      return;
    }
    go(r.tool);
    if (r.tool === 'teamwork') {
      const safe = 'replay' in r ? (r.replay as Fields | undefined) : undefined;
      const retained = previewSet && previewSet.session === session ? previewSet : undefined;
      if (retained) {
        const fields = { ...retained };
        for (const k of ['dispatch', 'planHash', 'hash', 'signature', 'session', 'seq']) delete fields[k];
        set(fields);
      } else if (safe) {
        set({
          goal: String(safe.goal || ''),
          mode: String(safe.mode || 'auto'),
          acceptance: String(safe.acceptance || ''),
          target: String(safe.target || '.'),
        });
        toast('已恢复目标与验收条件，请重新选择材料和模型。');
      }
      return;
    }
    const rerun = state?.targets.find((t) => t.path === r.target);
    if (rerun && r.tool === 'verify' && rerun.checks.some((v) => v.id === r.source))
      set({ target: rerun.path, script: r.source || '' });
    if (r.tool === 'review' && ['working', 'staged'].includes(r.source || '')) set({ scope: r.source! });
  };
  const prose = useMemo(() => {
    if (!confirm || !tool) return '';
    const f = confirm;
    if (tool === 'teamwork' && f.dispatch)
      return '将根据预览新建独立的 DSH 专家会话，可能消耗模型额度。开发方案可能写入隔离副本，保留当前工作区。请确认分工、目录和模型。';
    if (tool === 'compare')
      return (
        '将创建 ' +
        String(f.ideas)
          .split('\n')
          .filter((v) => v.trim()).length +
        ' 个独立的 DSH 会话，可能产生模型费用。' +
        (f.isolate === 'git' ? '会新增本地分支与工作树。' : '使用独立文本副本。') +
        (f.script ? '每个方案都将执行 ' + f.script + '，请仅运行可信代码。' : '不会自动运行代码。')
      );
    if (tool === 'review' && f.ai) return '将把脱敏后的部分代码差异和选定规则交给 DSH 模型复核，可能产生费用。';
    if (tool === 'settings')
      return (
        '仅保存此项目设置。' +
        (f.autoCheck ? '授权后会在对应文件变化时执行所选脚本，包含项目代码。' : '') +
        (f.gate ? '无法确认暂存区审查时，会拒绝能识别的 DSH 提交操作。' : '') +
        (f.gate && f.aiGate ? '检测到未审查的提交时，自动向模型发送脱敏后的差异与约定，并产生模型用量。' : '') +
        (f.autoAudit && f.allowExternalAudit ? '依赖变化时将向 OSV 提交无作用域的包名与版本。' : '')
      );
    if (tool === 'verify')
      return (
        '将从 ' +
        String(f.target) +
        ' 调用 ' +
        selected?.manager +
        ' run ' +
        String(f.script) +
        '。项目脚本会以当前用户身份在本机执行，可写入文件或访问网络。'
      );
    if (tool === 'journey' || tool === 'load')
      return (
        '目标 ' +
        String(f.url) +
        '。' +
        (tool === 'load'
          ? '将发起 ' + String(f.count) + ' 次 GET 请求。'
          : '将打开独立测试浏览器并保存截图。' +
            (f.launch ? '会启动并停止项目服务。' : '') +
            (f.forms ? '允许与该站点交互并提交表单。' : '')) +
        '请确认仅使用可测试的本地服务。'
      );
    if (tool === 'packages')
      return (
        '将包名和版本号发送给 OSV。' +
        (f.scoped ? '包含作用域包。' : '排除作用域包。') +
        '请确认没有不应披露的私有依赖。'
      );
    if (tool === 'archive')
      return f.copy
        ? '将为预览中的文件创建分类副本，原件保持不变。'
        : '读取本机 Downloads 内的文件名' + (f.content ? '和所选文件的部分正文。' : '。');
    if (f.source === 'postgres')
      return '从预先配置的只读视图读取指定列，先在内存中替换敏感字段，再输出本地 JSON。';
    if (tool === 'logs')
      return (
        (f.source === 'remote' ? '将从预设日志接口读取最近记录。' : '') +
        (f.import ? '会把识别到的异常保存到当前项目收件箱。' : '')
      );
    return '将从 ' + String(f.platform || f.source) + ' 读取指定资料，不写回外部平台。';
  }, [confirm, tool, selected]);
  function title() {
    if (active) return result?.title || '查看结果';
    return page === 'all' ? '工程工具' : page === 'history' ? '最近运行' : toolLabels[page];
  }
  const filtered = groups
    .map((g) => ({
      ...g,
      tools: g.tools.filter((k) =>
        [k, toolLabels[k], catalog[k].note, g.title].join(' ').toLowerCase().includes(q.toLowerCase().trim()),
      ),
    }))
    .filter((g) => g.tools.length);
  const entries = (values: Report[]) =>
    values.map((r) => (
      <button className="en-history-row" key={r.id} onClick={() => pick(r)}>
        <span>
          <strong>{r.title}</strong>
          <small>
            {when(r.started, true)} ·{' '}
            {[
              (r.originSession || r.session) === session && session ? '本会话' : '',
              r.target && r.target !== '.' ? r.target : '',
              r.progress ||
                r.metrics?.map((m) => m.label + ' ' + m.value).join(' / ') ||
                r.text.split('\n')[0]?.slice(0, 55),
            ]
              .filter(Boolean)
              .join(' · ')}
          </small>
        </span>
        {runStatus(r)}
        <ChevronRight size={16} />
      </button>
    ));
  const activities = state?.activity || [];
  const workBody = state && (
    <>
      <div className="en-stats">
        {[
          ['未完成任务', state.live.length],
          ['请求记录', activities.reduce((n, v) => n + v.calls, 0)],
          ['累计 Token', activities.reduce((n, v) => n + v.input + v.cached + v.written + v.output, 0)],
        ].map(([k, n]) => (
          <div key={k}>
            <small>{k}</small>
            <strong>{formatNumber(Number(n))}</strong>
          </div>
        ))}
      </div>
      <h3>任务进度</h3>
      {studio.work.length ? (
        studio.work.slice(0, 16).map((w) => (
          <button className="en-history-row" key={w.id} onClick={() => props.work(w.id)}>
            <span>
              <strong>
                {w.id} · {w.title}
              </strong>
              <small>{w.waiting || w.done + ' / ' + w.total + ' 个分工已交付'}</small>
            </span>
            <span>{workNames[w.state]}</span>
            <ChevronRight size={16} />
          </button>
        ))
      ) : (
        <p className="en-empty">还没有协作任务。可以从一份需求说明开始。</p>
      )}
      <h3>需求看板</h3>
      {state.checklist.length ? (
        state.checklist.map((d) => (
          <details key={d.id} className="en-checklist">
            <summary>
              {d.id} · {d.title}　{d.done}/{d.total} 已验收
            </summary>
            <progress max={d.total || 1} value={d.done} />
            {d.items.map((v, i) => (
              <div key={i}>
                <span>
                  {v.state === '已验收' ? '☑' : '☐'} {v.title}
                </span>
                {v.task ? (
                  <button type="button" className="en-flat" onClick={() => props.work(v.task!)}>
                    {v.task} · {v.state}
                    <ArrowUpRight size={12} />
                  </button>
                ) : (
                  <small>{v.state}</small>
                )}
              </div>
            ))}
            <button onClick={() => openDoc(d.id)}>
              {d.ready ? '查看分工' : '核对需求'}
              <ArrowUpRight size={14} />
            </button>
          </details>
        ))
      ) : (
        <button onClick={() => go('prd')}>
          <NotebookPen size={15} />
          拆解第一份需求
        </button>
      )}
      <h3>会话与用量</h3>
      <LiveSessions project={project} refresh={refresh} />
      {activities.length ? (
        <div className="en-table">
          <table>
            <thead>
              <tr>
                {['日期', '模型', '请求', '未缓存输入', '缓存读取', '缓存写入', '输出'].map((x) => (
                  <th key={x}>{x}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {activities.slice(0, 45).map((v, i) => (
                <tr key={i}>
                  {[v.day, v.model, v.calls, v.input, v.cached, v.written, v.output].map((x, j) => (
                    <td key={j}>{x}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="en-empty">尚未收到模型用量。仅汇总启用后宿主实际报告的数字，不推算费用。</p>
      )}
    </>
  );
  const configBody =
    state && tool && meta ? (
      <>
        <div className="en-desc">
          <span>{meta.note}</span>
          <div className="en-form-actions">
            {dock && (
              <FromComposer key={tool} tool={tool} session={session} fields={form} set={set} toast={toast} />
            )}
            {meta.sample && (
              <button
                className="en-flat"
                onClick={() => setForm({ ...cleanFields(selected, tool, state), ...meta.sample })}
              >
                填入样例
              </button>
            )}
          </div>
        </div>
        {changes && ['review', 'verify', 'diagram', 'handoff', 'prompt'].includes(tool) && (
          <details className="en-checklist en-change">
            <summary>
              第 {changes.turn} 轮　{changes.total} 个变更文件 {changes.partial ? '· 部分可见' : ''}
            </summary>
            {changes.files.slice(0, 25).map((v) => (
              <div key={v.path}>
                <span>{v.path}</span>
                <small>
                  +{v.added}　−{v.deleted}
                </small>
              </div>
            ))}
          </details>
        )}
        {tool === 'activity' ? (
          workBody
        ) : (
          <>
            <EngineeringFields
              tool={tool}
              state={state}
              fields={form}
              set={set}
              models={models}
              target={selected}
              toast={toast}
              session={session}
              seq={seq}
              files={changes?.files.map((v) => v.path) || []}
            />
            {tool === 'prompt' && (
              <FormFiles
                project={project}
                add={(name) =>
                  set({
                    files: [
                      ...new Set([
                        ...String(form.files || '')
                          .split('\n')
                          .filter(Boolean),
                        name,
                      ]),
                    ].join('\n'),
                  })
                }
              />
            )}
            <div className="en-submit">
              <button
                className="primary"
                disabled={
                  action.busy || (tool === 'verify' && !form.script) || (tool === 'compare' && !state.canGuard)
                }
                onClick={() => prepare()}
              >
                {action.busy ? <LoaderCircle className="en-spin" /> : <Play />}
                {meta.cta}
              </button>
              {tool === 'compare' && !state.canGuard ? (
                <small>当前 DSH 未提供工具限制能力。</small>
              ) : (
                <small>仅在当前项目下记录</small>
              )}
            </div>
          </>
        )}
        {tool === 'memory' && (
          <>
            <h3>已确认的项目决定</h3>
            {state.decisions.filter((d) => d.active).length ? (
              state.decisions
                .filter((d) => d.active)
                .map((d) => (
                  <div className="en-note" key={d.id}>
                    <strong>{d.title}</strong>
                    <p>{d.body}</p>
                    <small>
                      {d.source}　{when(d.at, true)}
                    </small>
                    <button
                      className="en-flat"
                      onClick={() => void runAction(() => configure({ action: 'retire', id: d.id }))}
                    >
                      标为已取代
                    </button>
                  </div>
                ))
            ) : (
              <p className="en-empty">当前项目还没有生效的决定。</p>
            )}
          </>
        )}
        {tool === 'habits' && (
          <>
            <h3>建议的项目约定</h3>
            {state.suggestions.length ? (
              state.suggestions.map((s) => (
                <div className="en-note" key={s.label}>
                  <strong>
                    {s.label} · {s.count} 次
                  </strong>
                  <p>{s.rule}</p>
                  <button onClick={() => propose(s)}>核对并采纳</button>
                </div>
              ))
            ) : (
              <p className="en-empty">记录一次反馈后会在这里显示匹配建议。</p>
            )}
            {state.feedback.length > 0 && (
              <details className="en-checklist">
                <summary>反馈记录 · {state.feedback.length}</summary>
                {state.feedback.map((x, i) => (
                  <p key={i}>{x}</p>
                ))}
              </details>
            )}
          </>
        )}
      </>
    ) : null;
  return (
    <div className={'engineering' + (dock ? ' in-chat' : '')}>
      <header className="en-head">
        {(active || page !== 'all') && (
          <button className="icon" aria-label="返回工具列表" onClick={() => go('all')}>
            <ArrowLeft />
          </button>
        )}
        <div className="en-title">
          <strong>{title()}</strong>
          <small>
            <Folder size={13} />
            {board.project.title}
          </small>
        </div>
        <span className="spacer" />
        <button className="en-flat" aria-label="最近运行" title="最近运行" onClick={() => go('history')}>
          <History size={16} />
          <span>记录{latest.length ? ' · ' + latest.length : ''}</span>
        </button>
        <button className="icon" title="刷新" aria-label="刷新工程状态" onClick={update}>
          <RefreshCw size={15} className={busyRead ? 'en-spin' : ''} />
        </button>
        <button className="icon" title="模型与保护" aria-label="模型与保护" onClick={() => go('settings')}>
          <Settings2 size={16} />
        </button>
      </header>
      <div className="en-frame">
        <aside className="en-nav">
          <button className={page === 'all' && !active ? 'selected' : ''} onClick={() => go('all')}>
            <Layers3 />
            全部工具
          </button>
          {groups.map((g) => (
            <div key={g.title}>
              <small>{g.title}</small>
              {g.tools.map((key) => {
                const Icon = catalog[key].icon;
                return (
                  <button
                    key={key}
                    className={page === key && !active ? 'selected' : ''}
                    onClick={() => go(key)}
                  >
                    <Icon />
                    {toolLabels[key]}
                  </button>
                );
              })}
            </div>
          ))}
        </aside>
        <main className="en-body" ref={content}>
          <FormError error={err || (showError ? action.error : '')} />
          {err && !state && (
            <button onClick={update}>
              <RefreshCw />
              重新读取项目
            </button>
          )}
          {reportError && (
            <div className="en-inline-error" role="alert">
              <span>{reportError}</span>
              {active && (
                <button
                  onClick={() => {
                    setReportError('');
                    retryResult((n) => n + 1);
                  }}
                >
                  <RefreshCw />
                  重试
                </button>
              )}
              <button onClick={() => go('history')}>查看记录</button>
            </div>
          )}
          {!state && !err && (
            <div className="en-loading">
              <LoaderCircle className="en-spin" />
              正在识别项目…
            </div>
          )}
          {state &&
            (!active ? (
              page === 'all' ? (
                <>
                  <div className="en-search">
                    <Search size={17} />
                    <input
                      type="search"
                      placeholder="搜索工具或操作"
                      value={q}
                      onChange={(e) => query(e.target.value)}
                      aria-label="搜索工程工具"
                    />
                  </div>
                  {!q && recentlyUsed.length > 0 && (
                    <div className="en-pills en-recent" aria-label="最近使用">
                      <small>最近使用</small>
                      {recentlyUsed.map((k) => (
                        <button key={k} onClick={() => go(k)}>
                          {toolLabels[k]}
                        </button>
                      ))}
                    </div>
                  )}
                  {!q && latest.length > 0 && (
                    <section>
                      <h3>正在执行</h3>
                      {entries(latest)}
                    </section>
                  )}
                  {!q && changes && (
                    <div className="en-highlight">
                      <div>
                        <strong>
                          第 {changes.turn} 轮有 {changes.total} 个文件变化
                        </strong>
                        <small>可核对本轮差异，也可以运行项目检查。</small>
                      </div>
                      <button onClick={() => go('review')}>
                        查看改动
                        <ArrowRight size={14} />
                      </button>
                    </div>
                  )}
                  {filtered.map((g) => (
                    <section key={g.title}>
                      <h3>{g.title}</h3>
                      <div className="en-grid">
                        {g.tools.map((k) => {
                          const { icon: Icon, note } = catalog[k];
                          return (
                            <button className="en-card" key={k} onClick={() => go(k)}>
                              <Icon />
                              <span>
                                <strong>{toolLabels[k]}</strong>
                                <small>{note}</small>
                              </span>
                              <ChevronRight />
                            </button>
                          );
                        })}
                      </div>
                    </section>
                  ))}
                  {!filtered.length && <p className="en-empty">没有找到对应工具，试试“审查”或“日志”。</p>}
                </>
              ) : page === 'history' ? (
                <section className="en-history">
                  <div className="en-search">
                    <Search size={17} />
                    <input
                      type="search"
                      value={historyQuery}
                      onChange={(e) => findRun(e.target.value)}
                      placeholder="查找工具、目录或报告文字"
                      aria-label="查找运行记录"
                    />
                  </div>
                  <div className="en-pills en-filters">
                    {(
                      [
                        ['all', '全部'],
                        ['running', '执行中'],
                        ['attention', '需处理'],
                      ] as const
                    ).map(([k, l]) => (
                      <button aria-pressed={activityFilter === k} key={k} onClick={() => filter(k)}>
                        {l}
                      </button>
                    ))}
                    {session && (
                      <button aria-pressed={mine} onClick={() => mineOnly((v) => !v)}>
                        仅本会话
                      </button>
                    )}
                  </div>
                  {visibleHistory.length ? (
                    entries(visibleHistory)
                  ) : recent.length ? (
                    <div className="en-empty">
                      <p>没有符合条件的记录。</p>
                      <button
                        onClick={() => {
                          findRun('');
                          filter('all');
                          mineOnly(false);
                        }}
                      >
                        取消筛选
                      </button>
                    </div>
                  ) : (
                    <div className="en-empty">
                      <p>还没有运行记录。可以先了解当前项目的环境与脚本。</p>
                      <button onClick={() => go('doctor')}>打开项目体检</button>
                    </div>
                  )}
                </section>
              ) : (
                configBody
              )
            ) : !result ? (
              reportError ? null : (
                <div className="en-loading">
                  <LoaderCircle className="en-spin" />
                  正在读取进度…
                </div>
              )
            ) : (
              <>
                <div className="en-result-head">
                  {runStatus(result)}
                  <small>{when(result.started, true)}</small>
                  <span className="spacer" />
                  {result.status === 'running' ? (
                    <button
                      onClick={() =>
                        void runAction(() => api('engineering/stop', { project }, { id: result.id }))
                      }
                    >
                      <Square size={13} />
                      停止
                    </button>
                  ) : (
                    <button onClick={() => redo(result)}>{fromThisForm ? '返回参数' : '重新配置'}</button>
                  )}
                </div>
                {page === 'history' && (
                  <button
                    className="en-flat"
                    onClick={() => {
                      selectRun('');
                      show(undefined);
                      setReportError('');
                    }}
                  >
                    <ArrowLeft />
                    返回运行记录
                  </button>
                )}
                {result.verification === 'stale' && (
                  <div role="alert" className="en-info warn">
                    <TriangleAlert />
                    <span>代码或检查定义已经变化。这份报告只能说明运行时的状态，请重新验证后再验收。</span>
                  </div>
                )}
                {result.verification === 'unknown' && (
                  <div className="en-info warn">
                    <TriangleAlert />
                    <span>无法完整核对当前版本，验收前请检查最新代码。</span>
                  </div>
                )}
                {result.status === 'running' && (
                  <div className="en-progress">
                    <div />
                    <span>{result.progress || '正在处理…'}</span>
                  </div>
                )}
                {result.metrics && (
                  <div className="en-stats">
                    {result.metrics.map((m) => (
                      <div key={m.label}>
                        <small>{m.label}</small>
                        <strong>{m.value}</strong>
                      </div>
                    ))}
                  </div>
                )}
                {result.nodes && <Trace report={result} />}
                {result.text && <pre className="en-output">{result.text}</pre>}
                {result.table && result.table.rows.length > 0 && (
                  <div className="en-table">
                    <table>
                      <thead>
                        <tr>
                          {result.table.headers.map((h, i) => (
                            <th key={i}>{h}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {result.table.rows.map((row, i) => (
                          <tr key={i}>
                            {row.map((v, j) => (
                              <td key={j}>{v}</td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                {pendingPlan && (
                  <div className="en-highlight en-start-plan">
                    <div>
                      <strong>
                        {spent.has(result.id)
                          ? '已按此分工派发'
                          : validPlan && planFields
                            ? '核对分工后再启动'
                            : '请重新预览分工'}
                      </strong>
                      <small>
                        {!state.host || !state.canGuard
                          ? '当前宿主不能启动受控专家会话，仍可查看和复制分工。'
                          : spent.has(result.id)
                            ? '可在运行记录中查看本次协作。'
                            : !validPlan
                              ? '分工预览已超过 30 分钟。重新预览可核对最新项目状态。'
                              : !planFields
                                ? '此预览来自其他窗口或会话。请重新选择材料并核对信息。'
                                : '只在确认后创建会话。此次预览 30 分钟内有效，启动后不可重复使用。'}
                      </small>
                    </div>
                    {validPlan && planFields ? (
                      <button
                        className="primary"
                        disabled={action.busy || !result.version || !state.host || !state.canGuard}
                        onClick={dispatch}
                      >
                        按此分工启动
                      </button>
                    ) : (
                      <button onClick={() => redo(result)}>重新预览分工</button>
                    )}
                  </div>
                )}
                {result.options?.map((o, i) => (
                  <div className="en-note" key={i}>
                    <strong>
                      {o.label} · {o.status}
                    </strong>
                    <small>{o.model}</small>
                    <p>{o.summary}</p>
                    {o.changed?.length ? (
                      <details>
                        <summary>{o.changed.length} 个文件变化</summary>
                        {o.changed.map((v) => (
                          <code key={v}>{v}</code>
                        ))}
                      </details>
                    ) : null}
                    {o.directory && (
                      <>
                        <code>{o.directory}</code>
                        <button
                          className="en-flat"
                          onClick={() => void copy(o.directory!, toast, '已复制副本目录')}
                        >
                          <Folder />
                          复制副本路径
                        </button>
                      </>
                    )}
                  </div>
                ))}
                {result.doc && (
                  <button className="en-inline" onClick={() => openDoc(result.doc!)}>
                    <BookOpen />
                    打开需求 {result.doc}
                    <ChevronRight />
                  </button>
                )}
                {result.tool === 'archive' &&
                  fromThisForm &&
                  result.version &&
                  ['done', 'attention'].includes(result.status) &&
                  result.metrics?.[2]?.value === '0' &&
                  Number(result.metrics?.[0]?.value) > 0 && (
                    <button
                      className="en-inline"
                      onClick={() => prepare({ signature: result.version!, copy: true }, previewSet)}
                    >
                      按预览创建分类副本
                    </button>
                  )}
                <Outputs project={project} run={result} toast={toast} zoom={magnify} />
                {!!result.draft && (
                  <ChatDraft
                    key={project + '|' + session + '|' + result.id}
                    run={result}
                    toast={toast}
                    session={session}
                    dock={dock}
                    project={project}
                    compose={props.compose}
                  />
                )}
              </>
            ))}
        </main>
      </div>
      {confirm && meta && (
        <Modal
          title={confirm.dispatch ? '确认启动专家协作' : confirm.copy ? '确认创建分类副本' : '确认' + meta.cta}
          close={() => approve(undefined)}
          busy={action.busy}
        >
          <div className="form-stack">
            <p className="en-confirm">{prose}</p>
            <div className="en-command">
              <b>
                {board.project.title} · {String(confirm.target || '.')}
              </b>
              {!!confirm.script && (
                <code>{selected?.checks.find((v) => v.id === confirm.script)?.command}</code>
              )}
            </div>
            <div className="buttons">
              <button onClick={() => approve(undefined)}>取消</button>
              <button
                className="primary"
                disabled={action.busy}
                onClick={() => {
                  const fields = confirm;
                  approve(undefined);
                  void runAction(() => submit(fields));
                }}
              >
                确认执行
              </button>
            </div>
          </div>
        </Modal>
      )}
      {pendingRule && (
        <Modal title="核对项目约定" close={() => propose(undefined)}>
          <div className="form-stack">
            <textarea
              value={pendingRule.rule}
              onChange={(e) => propose({ ...pendingRule, rule: e.target.value })}
            />
            <div className="buttons">
              <button onClick={() => propose(undefined)}>取消</button>
              <button
                className="primary"
                onClick={() =>
                  void runAction(() =>
                    configure({ action: 'preference', title: pendingRule.label, body: pendingRule.rule }),
                  )
                }
              >
                加入项目规则
              </button>
            </div>
          </div>
        </Modal>
      )}
      {zoom && (
        <Modal title="查看走查截图" close={() => magnify('')} variant="wide">
          <div className="en-zoom">
            <img alt="走查截图" src={zoom} />
          </div>
        </Modal>
      )}
    </div>
  );
}
function LiveSessions({ project, refresh }: { project: string; refresh: number }) {
  const [items, set] = useState<{ session: string; title: string; running?: boolean; archived?: boolean }[]>(
    [],
  );
  useEffect(() => {
    const ctrl = new AbortController();
    void api<{ sessions: typeof items }>('dsh/catalog', { project }, undefined, ctrl.signal)
      .then((v) => {
        if (!ctrl.signal.aborted)
          set(
            v.sessions
              .filter((i) => !i.archived)
              .sort((a, b) => Number(b.running) - Number(a.running))
              .slice(0, 8),
          );
      })
      .catch(() => {});
    return () => ctrl.abort();
  }, [project, refresh]);
  return (
    <div className="en-pills">
      {items.map((v) => (
        <span key={v.session}>
          <Clock3 size={14} />
          {v.title} · {v.running ? '执行中' : '空闲'}
        </span>
      ))}
    </div>
  );
}
