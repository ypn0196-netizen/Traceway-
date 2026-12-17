import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { atomic, readState } from '../cases';
import { object, validate, InputError } from '../input';
import type { Traceway } from '../service';
import { workNames } from '../../shared/work';
import {
  defaults,
  toolLabels,
  preferenceCandidates,
  type ChangeTurn,
  type Decision,
  type EngineeringSettings,
  type EngineeringState,
  type Fields,
  type Report,
  type ToolId,
  type UsageRow,
} from '../../shared/engineering';
import { doctor, localPath, pickTarget, reviewDiff, safeText, targets, restrictPath, slash } from './local';
import { verify, review, compare, verificationFreshness } from './checks';
import { teamwork } from './experts';
import { community, logTriage, measure, packages } from './connectors';
import { generate, mask } from './data';
import { archive, contract, diagram, handoff, prd, prompt, scaffold, summary } from './documents';
import { journey } from './browser';
import { rowsToText, type JobContext } from './types';
import type { EngineeringHost } from './host';
import type { ChatPlan } from '../../shared/conversation';

type Journal = {
  savedFlows?: { session: string; ui: ChatPlan }[];
  root: string;
  changes: ChangeTurn[];
  reports: Report[];
  settings: EngineeringSettings;
  decisions: Decision[];
  feedback: string[];
  activity: UsageRow[];
};
type Body = Record<string, unknown>;
const jobs: Partial<Record<ToolId, (c: JobContext) => Promise<void>>> = {
  teamwork,
  verify,
  review,
  compare,
  doctor: (c) => doctor(c.root, c.target, c.report),
  journey,
  load: measure,
  logs: logTriage,
  packages,
  prd,
  summary,
  community,
  mock: generate,
  mask,
  diagram,
  archive,
  prompt,
  handoff,
  scaffold,
  contract,
};
function cleanFields(raw: unknown) {
  const data: Fields = {};
  for (const [key, value] of Object.entries(object(raw)))
    if (/^[a-z][a-zA-Z0-9]{0,32}$/.test(key) && ['string', 'number', 'boolean'].includes(typeof value))
      data[key] = value as string | boolean | number;
  return data;
}
function omitDetails(r: Report): Report {
  return {
    ...r,
    text: r.text.slice(0, 170),
    files: r.files.map((f) => ({ ...f })),
    draft: undefined,
    options: undefined,
    nodes: undefined,
    edges: undefined,
    table: undefined,
  };
}
const localDate = () => {
  const now = new Date();
  return new Date(+now - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};
export class Engineering {
  host?: EngineeringHost;
  private store = new Map<string, Journal>();
  private live = new Map<string, { controller: AbortController; project: string; request: string }>();
  private finished = new Map<string, number>();
  private queue = new Map<string, NodeJS.Timeout>();
  private activeRuns = new Map<string, Promise<void>>();
  private seenUsage = new Set<string>();
  private closed = false;
  private flushTimers = new Map<string, NodeJS.Timeout>();
  constructor(
    private service: Traceway,
    private notify: () => void,
  ) {}
  private filename(id: string) {
    validate(/^(?:playground|p-[a-f0-9]{14})$/.test(id), '项目编号无效。');
    return path.join(this.service.home, 'engineering', id, 'project.json');
  }
  private load(id: string): Journal {
    const prev = this.store.get(id),
      profile = this.service.profiles.get(id);
    validate(profile && !profile.detached, '项目已移除，请重新选择。', 404);
    if (prev && prev.root === profile.root) return prev;
    const state = readState<Journal>(this.filename(id), {
      root: profile.root,
      changes: [],
      reports: [],
      settings: { ...defaults, approvals: {} },
      decisions: [],
      feedback: [],
      activity: [],
    });
    validate(path.resolve(state.root) === path.resolve(profile.root), '项目位置发生变化，请重新建立关联。');
    for (const r of state.reports)
      if (r.status === 'running') {
        r.status = 'failed';
        r.text = '上次运行被中断，请人工确认后再试。';
        r.finished = Date.now();
        r.progress = '';
      }
    state.settings = { ...defaults, ...state.settings };
    this.store.set(id, state);
    return state;
  }
  private save(id: string, later = false) {
    const prev = this.flushTimers.get(id);
    clearTimeout(prev);
    this.flushTimers.delete(id);
    const write = () => {
      this.flushTimers.delete(id);
      const data = this.store.get(id);
      if (data) atomic(this.filename(id), data);
      this.notify();
    };
    if (later) {
      const timer = setTimeout(() => {
        try {
          write();
        } catch {}
      }, 350);
      timer.unref();
      this.flushTimers.set(id, timer);
    } else write();
  }
  settings(id: string) {
    return this.load(id).settings;
  }
  history(id: string) {
    return this.load(id).reports;
  }
  savedFlow(id: string, session: string) {
    return this.load(id).savedFlows?.find((f) => f.session === session)?.ui;
  }
  rememberFlow(id: string, session: string, plan?: ChatPlan) {
    const d = this.load(id);
    const rows = (d.savedFlows || []).filter((f) => f.session !== session);
    if (plan) rows.unshift({ session, ui: { ...plan, executable: false, needsPreview: true } });
    d.savedFlows = rows.slice(0, 60);
    this.save(id);
  }
  // A passive conversation refresh must not scan packages or enumerate unrelated reports in the client.
  forConversation(id: string, session: string) {
    const journal = this.load(id);
    return {
      turn: journal.changes.find((turn) => turn.session === session),
      reports: journal.reports.filter((r) => (r.originSession || r.session) === session),
    };
  }
  async settle(report: Report) {
    await this.activeRuns.get(report.id);
    return report;
  }
  projectForSession(session: string) {
    for (const [id, state] of this.store) {
      const profile = this.service.profiles.get(id);
      if (!profile || profile.detached || profile.root !== state.root) continue;
      if (
        state.reports.some(
          (report) => report.status === 'running' && report.options?.some((v) => v.session === session),
        )
      )
        return id;
    }
    return undefined;
  }
  decisions(id: string) {
    return this.load(id).decisions.filter((d) => d.active);
  }
  turnStatus(session: string, seq: number) {
    for (const [project, d] of this.store) {
      const profile = this.service.profiles.get(project);
      if (!profile || profile.detached || profile.root !== d.root) continue;
      const turn = d.changes.find((v) => v.session === session && v.seq === seq);
      if (!turn) continue;
      const report = d.reports.find(
        (v) =>
          v.originSession === session &&
          v.turnSeq === seq &&
          ['review', 'verify', 'journey', 'packages'].includes(v.tool),
      );
      if (!report) return {};
      const verified =
        report.verification === 'stale' ? '已过期' : report.verification === 'unknown' ? '需复核版本' : '';
      const message =
        verified ||
        report.progress ||
        (report.status === 'done' && report.tool === 'verify' ? report.metrics?.[0]?.value : '') ||
        { done: '已完成', running: '正在执行', attention: '需核对', failed: '失败', cancelled: '已取消' }[
          report.status
        ];
      return {
        reportId: report.id,
        status: verified ? 'attention' : report.status,
        label: report.title + ' · ' + message.slice(0, 45),
      };
    }
    return {};
  }
  private dir(id: string, run: string) {
    validate(/^[a-f0-9-]{36}$/.test(run), '运行编号无效。');
    return path.join(path.dirname(this.filename(id)), 'results', run);
  }
  async asset(id: string, run: string, name: string) {
    const item = this.history(id).find((r) => r.id === run);
    const file = item?.files.find((f) => f.name === name);
    validate(file, '未找到该项目的附件。', 404);
    return { file, path: await localPath(this.dir(id, run), file.name, 'file', 1100 * 1024 * 1024) };
  }
  recordTurn(id: string, turn: ChangeTurn) {
    const state = this.load(id);
    const older = state.changes.find((v) => v.session === turn.session && v.turn === turn.turn);
    if (older && older.seq >= turn.seq) return;
    state.changes = state.changes.filter((v) => v !== older);
    if (turn.total > 0) state.changes.unshift(turn);
    state.changes = state.changes.slice(0, 45);
    this.save(id, true);
    if (this.finished.has(turn.session + '|' + turn.turn)) this.schedule(id, turn);
  }
  turnEnded(session: string, turn: number) {
    this.finished.set(session + '|' + turn, Date.now());
    if (this.finished.size > 240) this.finished.delete(this.finished.keys().next().value!);
    for (const [id, data] of this.store) {
      const change = data.changes.find((v) => v.session === session && v.turn === turn);
      if (change && Date.now() - change.at < 120000) this.schedule(id, change);
    }
  }
  private schedule(id: string, turn: ChangeTurn) {
    const key = turn.session + '|' + turn.turn;
    clearTimeout(this.queue.get(key));
    const settings = this.settings(id);
    if (
      !turn.files.length ||
      turn.partial ||
      !(settings.autoCheck || settings.autoReview || settings.autoAudit)
    )
      return;
    const timer = setTimeout(() => {
      this.queue.delete(key);
      void this.automate(id, turn).catch(() => {});
    }, 1100);
    timer.unref();
    this.queue.set(key, timer);
  }
  private async automate(id: string, turn: ChangeTurn) {
    const state = this.load(id);
    if (this.closed || state.changes[0]?.key !== turn.key) return;
    const files = turn.files.map((v) => v.path),
      list = await targets(state.root);
    const selected = pickTarget(list, files),
      prefs = this.settings(id);
    const common = { seq: turn.seq, session: turn.session, target: selected?.path || '.' };
    const run = async (tool: ToolId, fields: Fields) => {
      if (this.closed || state.changes[0]?.key !== turn.key) return;
      const report = await this.start(id, tool, fields, 'auto-' + tool + '-' + turn.key);
      await this.activeRuns.get(report.id);
    };
    if (prefs.autoReview) await run('review', { ...common, scope: 'turn', ai: false });
    if (prefs.autoAudit && files.some((s) => /(package\.json|pnpm-lock\.yaml|package-lock\.json)$/.test(s)))
      await run('packages', { ...common, online: prefs.allowExternalAudit });
    if (prefs.autoCheck && selected) {
      const choice = selected.checks.find((s) => s.id === prefs.preferredCheck);
      if (
        choice &&
        prefs.approvals[selected.path + '|' + choice.id] === choice.hash &&
        !files.some(
          (s) =>
            restrictPath(s) ||
            /(?:\.npmrc|\.yarnrc|package\.json|\.lock|lock\.yaml|lock\.json|\.pnpmfile)/i.test(s),
        ) &&
        files.every((f) => pickTarget(list, [f])?.path === selected.path)
      )
        await run('verify', { ...common, script: choice.id, hash: choice.hash });
    }
  }
  usage(id: string, key: string, model: string, data: Body) {
    if (this.seenUsage.has(key) || !Object.keys(data).length) return;
    this.seenUsage.add(key);
    if (this.seenUsage.size > 6000) this.seenUsage.delete(this.seenUsage.keys().next().value!);
    const state = this.load(id),
      day = localDate();
    let row = state.activity.find((v) => v.day === day && v.model === model);
    if (!row) {
      row = { day, model, calls: 0, input: 0, output: 0, cached: 0, written: 0 };
      state.activity.unshift(row);
    }
    const count = (k: string) =>
      typeof data[k] === 'number' && Number.isFinite(data[k]) ? Math.max(0, Number(data[k])) : 0;
    row.calls++;
    row.input += count('inputTokens');
    row.output += count('outputTokens');
    row.cached += count('cacheReadTokens');
    row.written += count('cacheWriteTokens');
    state.activity = state.activity.slice(0, 360);
    this.save(id, true);
  }
  async checkCommit(id: string, cwd: string, command: string, session = '') {
    const settings = this.settings(id);
    if (!settings.gate) return '';
    if (
      !/^\s*git(?:\.exe)?\s+commit\b/i.test(command) ||
      /[;&|\r\n]/.test(command) ||
      /\s(?:--all|-a\S*|--include|--only|--interactive|--patch|--amend|--)(?:\s|$)/.test(command)
    )
      return '需要先单独暂存并审查。请核对本次提交范围。';
    const changes = await reviewDiff(cwd, true);
    if (!changes.diff || changes.partial || changes.findings.some((x) => x.severity === 'block'))
      return '暂存区为空、差异不完整或有阻塞项，请先核对。';
    const relative = slash(path.relative(this.load(id).root, cwd)) || '.';
    const runs = this.history(id);
    if (
      settings.blockHigh &&
      changes.files.some((path) =>
        /(?:^|\/)(?:package\.json|package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lock)$/.test(path),
      )
    ) {
      const scan = runs.find(
        (v) =>
          v.tool === 'packages' &&
          v.target === relative &&
          v.audit?.stage === changes.key &&
          Date.now() - v.started < 86400000,
      );
      if (!scan?.audit?.complete)
        return '本次暂存区涉及依赖。请先在相同目录运行「依赖与许可」并联网核对版本，缺少完整结果时暂停提交。';
      if (scan.audit.high > 0) return '依赖包含高风险公告，请先核对受影响版本并处理。';
    }
    const latest = runs.find(
      (v) =>
        v.tool === 'review' &&
        v.source === 'staged' &&
        v.version === changes.key &&
        (!settings.aiGate || v.model),
    );
    if (latest) return latest.status === 'done' ? '' : '该版本尚有审查事项，请核对后重新运行暂存区审查。';
    if (settings.aiGate) {
      if (!this.host?.canGuard) return '独立审查服务未就绪，请稍后重试。';
      if (!runs.some((v) => v.tool === 'review' && v.status === 'running')) {
        await this.start(
          id,
          'review',
          { scope: 'staged', session, target: relative, ai: true },
          'gate-' + changes.key,
        );
      }
      return '已安排独立只读审查。请在寻迹记录中查看结果，通过后再提交。';
    }
    return '暂存区缺少对应的通过记录。请在聊天工具中运行「提交前审查」，选择 Git 暂存区。';
  }
  async state(id: string): Promise<EngineeringState> {
    const d = this.load(id),
      team = this.service.teams.get(id)!,
      lib = this.service.libraries.get(id)!;
    const studio = team.dashboard(),
      all = new Map(studio.work.map((v) => [v.id, v]));
    const checklist = lib
      .index()
      .requirements.slice(0, 30)
      .map((row) => {
        const doc = lib.requirement(row.id),
          items = doc.content.slices.map((s) => {
            const task = s.taskId ? all.get(s.taskId) : undefined;
            return {
              title: s.title,
              state: task ? workNames[task.state] : s.taskId ? '已归档' : '未建任务',
              task: s.taskId,
            };
          });
        return {
          id: doc.id,
          title: doc.content.title,
          ready: doc.confirmed === doc.version,
          total: items.length,
          done: items.filter((i) => i.state === '已验收').length,
          items,
        };
      });
    const active = studio.work
      .filter((t) => !['accepted', 'stopped'].includes(t.state))
      .map((t) => ({ title: t.title, state: workNames[t.state], id: t.id }));
    return {
      project: id,
      targets: await targets(d.root),
      recent: d.reports.map(omitDetails),
      changes: d.changes.slice(0, 18),
      settings: { ...d.settings, approvals: { ...d.settings.approvals } },
      host: !!studio.host.connected,
      canGuard: !!this.host?.canGuard,
      canRoute: !!this.host?.canRoute,
      runtime: process.versions.node,
      integrations: Object.fromEntries(
        ['NOTION_TOKEN', 'FEISHU_TOKEN', 'GITHUB_TOKEN', 'GITEE_TOKEN', 'LOG_URL', 'READONLY_PG'].map((n) => [
          n,
          !!process.env['TRACEWAY_' + n],
        ]),
      ),
      suggestions: preferenceCandidates(d.feedback),
      decisions: d.decisions,
      feedback: d.feedback.slice(0, 30),
      activity: d.activity,
      live: active,
      location: path.dirname(this.filename(id)),
      checklist,
    };
  }
  async configure(id: string, raw: Body) {
    const data = this.load(id),
      fields = cleanFields(raw);
    if (fields.action === 'feedback') {
      const note = safeText(fields.text, 380);
      validate(note, '请记录这次退回的原因。');
      data.feedback.unshift(note);
      data.feedback = data.feedback.slice(0, 160);
    } else if (fields.action === 'preference') {
      const body = safeText(fields.body, 670),
        title = safeText(fields.title, 78);
      validate(title && body, '请填写规则名称与内容。');
      const team = this.service.teams.get(id)!;
      validate(!team.rules.some((v) => v.body === body), '相同规则已存在。');
      team.configure({ rule: { title, body, keywords: [], roles: [], path: '' } });
    } else if (fields.action === 'decision') {
      const body = safeText(fields.body, 1200),
        title = safeText(fields.title, 86);
      validate(title && body, '请填写决定与适用条件。');
      for (const v of data.decisions) if (v.title === title) v.active = false;
      data.decisions.unshift({
        id: randomUUID(),
        title,
        body,
        source: safeText(fields.source, 120),
        at: Date.now(),
        active: true,
      });
      data.decisions = data.decisions.slice(0, 96);
    } else if (fields.action === 'retire') {
      const item = data.decisions.find((d) => d.id === fields.id);
      validate(item, '决定不存在。');
      item.active = false;
    } else if (fields.action === 'settings') {
      const next = { ...data.settings, approvals: { ...data.settings.approvals } };
      for (const k of [
        'guard',
        'gate',
        'aiGate',
        'blockHigh',
        'routing',
        'autoCheck',
        'autoReview',
        'autoAudit',
        'allowExternalAudit',
      ] as const)
        if (typeof fields[k] === 'boolean') next[k] = fields[k];
      if (!next.gate) {
        next.aiGate = false;
        next.blockHigh = false;
      }
      for (const k of ['light', 'strong'] as const)
        if (typeof fields[k] === 'string') next[k] = String(fields[k]).slice(0, 240);
      validate(!(next.guard || next.gate) || this.host?.canGuard, '当前环境无法应用 DSH 工具保护。');
      if (next.routing) {
        const ids = (await this.host?.models())?.map((m) => m.id) || [];
        validate(
          next.strong && next.light && ids.includes(next.strong) && ids.includes(next.light),
          '请从当前模型目录中选好两个任务档位。',
        );
      }
      if (next.autoCheck) {
        const selected = (await targets(data.root)).find((v) => v.path === fields.target),
          check = selected?.checks.find((v) => v.id === fields.script);
        validate(
          selected && check && fields.hash === check.hash && fields.trust === true,
          '需要确认此项目和检查脚本，定义变化后请重新授权。',
        );
        next.approvals = { [selected.path + '|' + check.id]: check.hash };
        next.preferredCheck = check.id;
      } else next.approvals = {};
      data.settings = next;
    } else throw new InputError('不支持的工程设置。');
    this.save(id);
    return { ok: true };
  }
  feedback(id: string, reason: string) {
    if (!reason.trim()) return;
    const s = this.load(id);
    s.feedback.unshift(safeText(reason, 380));
    s.feedback = s.feedback.slice(0, 160);
    this.save(id, true);
  }
  async start(id: string, tool: ToolId, fields: Fields, request: string) {
    validate(!this.closed && Object.hasOwn(jobs, tool), '当前工具不可用。');
    const state = this.load(id);
    const existing = state.reports.find((v) => v.reference === request);
    if (existing) return existing;
    validate(
      [...this.live.values()].filter((v) => v.project === id).length < 3,
      '已有三项工作正在执行，请稍后再试。',
      409,
    );
    if (
      ['verify', 'compare', 'journey', 'load', 'archive', 'mock', 'mask', 'review', 'teamwork'].includes(tool)
    )
      validate(
        !state.reports.some((r) => r.status === 'running' && r.tool === tool),
        '相同工具已在执行，请等待或停止。',
        409,
      );
    const report: Report = {
      id: randomUUID(),
      reference: request,
      tool,
      title: toolLabels[tool],
      progress: '准备中…',
      started: Date.now(),
      status: 'running',
      text: '',
      files: [],
      session: String(fields.session || '') || undefined,
    };
    report.originSession = report.session;
    const matching = state.changes.find(
      (t) => t.session === report.originSession && (!Number(fields.seq) || t.seq === Number(fields.seq)),
    );
    if (matching) report.turnSeq = matching.seq;
    const controller = new AbortController();
    state.reports.unshift(report);
    if (state.reports.length > 60) {
      const index = state.reports.findLastIndex((v) => v.status !== 'running');
      if (index > 0) state.reports.splice(index, 1);
    }
    this.live.set(report.id, { controller, project: id, request });
    this.save(id);
    const task = this.execute(id, tool, fields, report, controller.signal).finally(() => {
      this.activeRuns.delete(report.id);
    });
    this.activeRuns.set(report.id, task);
    return report;
  }
  private async execute(id: string, tool: ToolId, fields: Fields, visible: Report, signal: AbortSignal) {
    const r: Report = { ...visible, files: [] };
    const root = this.load(id).root,
      dirName = this.dir(id, r.id);
    const progress = (text: string) => {
      if (!signal.aborted) {
        visible.progress = safeText(text, 170);
        visible.plan = r.plan;
        visible.title = r.title;
        if (r.replay?.goal) visible.replay = { goal: r.replay.goal };
        visible.options = r.options?.map((v) => ({ ...v }));
        this.notify();
      }
    };
    try {
      await fs.mkdir(dirName, { recursive: true, mode: 0o700 });
      const book = await this.service.book(id),
        team = this.service.teams.get(id)!,
        library = this.service.libraries.get(id)!;
      validate(!book.profile.detached && book.profile.root === root, '当前项目已发生变化。');
      const targetName = String(fields.target || '.');
      const dir = await localPath(root, targetName, 'dir');
      const needsPackage = ['verify', 'doctor', 'compare', 'journey', 'teamwork'].includes(tool);
      const target = needsPackage ? (await targets(root)).find((t) => t.path === targetName) : undefined;
      const turn = this.load(id).changes.find(
        (t) =>
          (!fields.session || fields.session === t.session) &&
          (!(r.turnSeq || Number(fields.seq)) || t.seq === (r.turnSeq || Number(fields.seq))),
      );
      const file = async (name: string, label: string, data?: string | Buffer) => {
        validate(/^[\w.-]{1,105}$/.test(name) && name !== '.' && name !== '..', '附件名格式不正确。');
        const filename = path.join(dirName, name);
        if (data !== undefined) await fs.writeFile(filename, data, { flag: 'wx', mode: 0o600 });
        const st = await fs.lstat(filename);
        validate(st.isFile() && !st.isSymbolicLink(), '附件不是普通文件。');
        r.files.push({
          name,
          label,
          bytes: st.size,
          kind: name.endsWith('.png')
            ? 'png'
            : /\.(?:md|ts|txt|json|mmd|puml|diff|patch)$/.test(name)
              ? 'text'
              : 'file',
        });
        return filename;
      };
      const context: JobContext = {
        service: this.service,
        book,
        team,
        library,
        project: id,
        root,
        dir,
        directory: dirName,
        host: this.host,
        fields,
        settings: this.settings(id),
        report: r,
        target,
        turn,
        progress,
        signal,
        file,
      };
      if (signal.aborted) throw Error('已取消');
      await jobs[tool]!(context);
      if (signal.aborted) throw Error('已取消');
      if (r.status === 'running') r.status = 'done';
      if (!r.draft && tool !== 'mask' && tool !== 'archive') r.draft = rowsToText(r).slice(0, 5600);
      r.text = r.text.slice(0, 24000);
      if (r.table)
        r.table.rows = r.table.rows.slice(0, 120).map((row) => row.map((x) => String(x).slice(0, 900)));
      if (r.files.length < 24 && r.text && tool !== 'archive' && tool !== 'mask')
        await file('report.md', '完整报告', rowsToText(r));
    } catch (e) {
      r.status = signal.aborted ? 'cancelled' : 'failed';
      r.text = signal.aborted
        ? '运行已取消。已完成的本机输出会保留。'
        : e instanceof InputError
          ? safeText(e.message, 840)
          : tool === 'mask'
            ? '数据处理未完成，请检查输入和格式。'
            : safeText((e as Error).message || '运行失败。', 540);
    } finally {
      r.finished = Date.now();
      r.progress = '';
      Object.assign(visible, r);
      this.live.delete(r.id);
      this.save(id);
    }
  }
  async api(id: string, action: string, body: Body, query: URLSearchParams) {
    if (action === 'state') return this.state(id);
    if (action === 'models') return (await this.host?.models(true)) || [];
    if (action === 'result') {
      const run = this.history(id).find((r) => r.id === query.get('id'));
      validate(run, '本次运行已不在最近记录内。', 404);
      if (run.tool === 'verify' && run.finished && run.status !== 'cancelled' && run.status !== 'failed') {
        const freshness = await verificationFreshness(this.load(id).root, run).catch(() => 'unknown' as const);
        if (freshness !== run.verification) {
          run.verification = freshness;
          this.save(id, true);
        }
      }
      return { ...run, directory: this.dir(id, run.id) };
    }
    if (action === 'configure') {
      validate(body.confirm === true, '请核对设置后再保存。');
      return this.configure(id, object(body.fields));
    }
    if (action === 'stop') {
      const current = this.live.get(String(body.id));
      validate(current && current.project === id, '没有正在运行的这项工作。', 404);
      current.controller.abort();
      return { ok: true };
    }
    validate(
      action === 'run' &&
        body.confirm === true &&
        typeof body.request === 'string' &&
        /^[a-f0-9-]{36}$/.test(body.request),
      '请先预览并确认本次操作。',
    );
    return this.start(id, body.tool as ToolId, cleanFields(body.fields), body.request);
  }
  async stop() {
    this.closed = true;
    for (const t of this.queue.values()) clearTimeout(t);
    this.host?.dispose();
    for (const v of this.live.values()) v.controller.abort();
    for (const [id, t] of this.flushTimers) {
      clearTimeout(t);
      this.save(id);
    }
    await Promise.allSettled(this.activeRuns.values());
  }
}
