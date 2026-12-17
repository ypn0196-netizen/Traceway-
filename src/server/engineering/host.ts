import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { Traceway } from '../service';
import type { Host } from '../plugin';
import { underneath } from '../dsh';
import { object, validate, InputError } from '../input';
import {
  selectRoute,
  type ProfileChoice,
  type ChangeTurn,
  type EngineeringSettings,
  type ChangedPath,
} from '../../shared/engineering';
import {
  candidateReadAllowed,
  candidateWriteAllowed,
  flagged,
  hash,
  restrictPath,
  safeText,
  slash,
} from './local';

type Data = Record<string, unknown>;
interface ContextTools {
  guard(fn: (exec: Invocation) => string | undefined): () => void;
}
interface Invocation {
  agent?: { session?: { id?: string; header?: { id?: string; cwd?: string } } };
  name: string;
  arguments?: Data;
}
interface Catalog {
  modelCatalog(): Promise<{
    groups: { id: string; models: { id: string; name?: string; reasoning?: unknown }[] }[];
    default?: { provider: string; model: string };
  }>;
}
interface ModelController {
  catalog(): ReturnType<Catalog['modelCatalog']>;
}
interface Permissions {
  names?: readonly string[];
  setPreset(request: { sessionId: string; preset: string }): unknown;
}
interface Agents {
  get(id: string): { model: { select(selection: { provider: string; model: string }): void } } | undefined;
}
interface Sessions {
  summary(
    id: string,
    seq: number,
  ): { cwd: string; files: ChangedPath[]; turn: number; total: number } | undefined;
  diff(
    id: string,
    seq: number,
    index: number,
    signal: AbortSignal,
  ): Promise<
    | {
        kind: string;
        before?: boolean;
        after?: boolean;
        hunks?: { oldStart: number; oldLines?: number; newStart: number; newLines?: number; lines: string[] }[];
        coarse?: boolean;
      }
    | undefined
  >;
}
interface Pending {
  kind: 'review' | 'candidate' | 'developer';
  dir: string;
  session: string;
  finish: (err?: string) => void;
  answer: string;
}
interface ModelInfo {
  resolveModelInfo(provider: string, id: string): Promise<{ inputModalities?: string[] }>;
}
const approvedRead = new Set([
  'read',
  'read_image',
  'glob',
  'grep',
  'traceway_list',
  'traceway_inspect',
  'traceway_context',
  'traceway_architecture',
  'traceway_source',
  'traceway_search',
  'traceway_rules',
  'traceway_requirements',
  'traceway_tasks',
]);
const writeTools = new Set(['write', 'edit', 'apply_patch', 'str_replace_editor']);
const shellTools = /^(?:bash|pwsh|powershell|shell|exec_command|run_command)$/i;
export function sensitiveRequest(exec: { name: string; arguments?: Data }) {
  const args = exec.arguments || {};
  if (writeTools.has(exec.name)) {
    const names = [
      args.file_path,
      args.path,
      args.file,
      ...String(args.patch ?? args.input ?? '')
        .split(/\r?\n/)
        .filter((l) => /^\*\*\* (?:Add File|Update File|Delete File|Move to): /.test(l))
        .map((l) => l.replace(/^.*?: /, '')),
    ];
    if (names.some((x) => typeof x === 'string' && restrictPath(x)))
      return '受保护的文件需要在项目外单独核对。';
  }
  if (shellTools.test(exec.name)) {
    const cmd = String(args.command ?? args.script ?? args.cmd ?? '');
    if (
      /\b(?:drop\s+(?:table|database|schema)|truncate\s+table|git\s+reset\s+--hard|git\s+clean\s+-[a-z]*f|rm\s+-[a-z]*(?:rf|fr)|remove-item\b[^\n]*(?:-recurse\b[^\n]*-force|-force\b[^\n]*-recurse))\b/i.test(
        cmd,
      )
    )
      return '检测到项目保护规则中的破坏性操作，请先核实范围。';
    if (
      /(?:^|[\s"'\\/])(?:\.env(?:\.[\w-]+)?|\.npmrc|[^\\/\s]+\.pem|credentials\.json)(?:\s|$|["'])/i.test(cmd)
    )
      return '命令涉及敏感配置，请改用变量名检查。';
  }
  return '';
}
export class EngineeringHost {
  private pending = new Map<string, Pending>();
  private release?: () => void;
  private profile?: ProfileChoice[];
  private closing = false;
  private modelsAt = 0;
  private routes = new Map<string, string>();
  private waiters = new Set<NodeJS.Timeout>();
  constructor(
    readonly service: Traceway,
    private ctx: Host,
    private readonly desktopFeatures = true,
  ) {
    const tools = this.get<ContextTools>('tools');
    const attach = (t: ContextTools | undefined) => {
      if (!this.release && t?.guard) this.release = t.guard((e) => this.guard(e));
    };
    if (tools?.guard) attach(tools);
    else if (ctx.inject) ctx.inject(['tools'], (c) => attach(c.get?.('tools') as ContextTools));
    if (!desktopFeatures) return;
    ctx.on?.(
      'tools/pre-execute',
      async (exec: Invocation, next: () => Promise<{ kind: string; [key: string]: unknown }>) => {
        if (
          !shellTools.test(exec.name) ||
          !/\bgit(?:\.exe)?\s+(?:-C\s+\S+\s+)?commit\b/i.test(
            String(exec.arguments?.command ?? exec.arguments?.script ?? ''),
          )
        )
          return next();
        const id = this.project(exec.agent?.session?.header?.cwd);
        if (!id || !this.service.engine.settings(id).gate) return next();
        const decision = await next();
        if (!['allow', 'ask'].includes(decision.kind)) return decision;
        try {
          const message = await this.service.engine.checkCommit(
            id,
            exec.agent?.session?.header?.cwd || '',
            String(exec.arguments?.command ?? exec.arguments?.script ?? ''),
            exec.agent?.session?.id,
          );
          return message ? { kind: 'deny', reason: message } : decision;
        } catch {
          return { kind: 'deny', reason: '提交审查未完成，请在寻迹中核对暂存区。' };
        }
      },
      { global: true, prepend: true },
    );
  }
  private get<T>(name: string): T | undefined {
    try {
      return this.ctx.get?.(name) as T | undefined;
    } catch {
      return undefined;
    }
  }
  get canGuard() {
    return !!this.release;
  }
  get canRoute() {
    return (
      !!(
        this.get<ModelController>('modelController')?.catalog ||
        this.get<Catalog>('sessionController')?.modelCatalog
      ) && !!this.get<Agents>('agents')?.get
    );
  }
  routeFor(session: string) {
    return this.routes.get(session);
  }
  project(cwd?: string) {
    if (!cwd) return;
    return [...this.service.profiles.values()]
      .filter((p) => !p.demo && !p.detached && underneath(p.root, cwd))
      .sort((a, b) => b.root.length - a.root.length)[0]?.id;
  }
  private guard(exec: Invocation) {
    const s = exec.agent?.session,
      sid = s?.id ?? s?.header?.id ?? '',
      job = this.pending.get(sid);
    if (job) {
      if (approvedRead.has(exec.name)) {
        if (exec.name.startsWith('traceway_'))
          return job.kind === 'review' && this.project(job.dir)
            ? undefined
            : '独立副本仅允许检索副本内的文件。';
        const args = exec.arguments || {};
        const requested = String(args.file_path ?? args.path ?? args.cwd ?? args.directory ?? '.');
        if (!candidateReadAllowed(job.dir, requested)) return '只允许读取当前任务目录内的普通源码。';
        if (
          exec.name === 'glob' &&
          typeof args.pattern === 'string' &&
          (/(^|[\\/])\.\.([\\/]|$)/.test(args.pattern) || path.isAbsolute(args.pattern))
        )
          return '检索范围须在任务目录内。';
        return;
      }
      if (job.kind !== 'review' && (exec.name === 'write' || exec.name === 'edit')) {
        const f = String(exec.arguments?.file_path || '');
        if (f && candidateWriteAllowed(job.dir, f, { allowTests: job.kind === 'developer' })) return;
      }
      return job.kind === 'review'
        ? '本次独立审查仅允许读取与检索。'
        : '方案会话仅允许在隔离副本中使用文件读写工具。';
    }
    if (!this.desktopFeatures) return;
    const id = this.project(s?.header?.cwd);
    if (id && this.service.engine.settings(id).guard) return sensitiveRequest(exec) || undefined;
    return undefined;
  }
  async models(refresh = false) {
    if (!refresh && this.profile && Date.now() - this.modelsAt < 60000) return this.profile;
    const controller = this.get<Catalog>('sessionController'),
      modelsController = this.get<ModelController>('modelController');
    if (!controller?.modelCatalog && !modelsController?.catalog) return [];
    const all = await (modelsController?.catalog ? modelsController.catalog() : controller!.modelCatalog()),
      llm = this.get<ModelInfo>('llm');
    // Keep the complete catalog for explicit selections and revalidation. Limit only
    // the optional capability lookups, prioritizing the user's default provider.
    const entries = (all.groups || []).flatMap((g) =>
      g.models.map((m) => ({
        provider: g.id,
        model: m.id,
        name: m.name || m.id,
        reasoning: !!m.reasoning,
        preferred: g.id === all.default?.provider && m.id === all.default?.model,
      })),
    );
    const priority = (row: (typeof entries)[number]) =>
      row.preferred ? 0 : row.provider === all.default?.provider ? 1 : 2;
    entries.sort((a, b) => priority(a) - priority(b));
    const prior = new Map((this.profile || []).map((m) => [m.id, m.vision]));
    const recent = Date.now() - this.modelsAt < 60000;
    const models = await Promise.all(
      entries.map(async (m, i) => {
        const id = m.provider + '/' + m.model;
        const cached = prior.get(id);
        const info =
          i < 120 && !(recent && cached !== undefined)
            ? await llm?.resolveModelInfo?.(m.provider, m.model).catch(() => undefined)
            : undefined;
        return {
          id,
          label: m.provider + ' / ' + m.name,
          preferred: m.preferred,
          reasoning: m.reasoning,
          vision: info?.inputModalities?.includes('image') ?? cached ?? false,
        };
      }),
    );
    this.profile = models;
    this.modelsAt = Date.now();
    return models;
  }
  async select(session: string, settings: EngineeringSettings, goal: string, requested?: string) {
    const id =
      requested ||
      (settings.routing ? (selectRoute('auto', goal) === 'strong' ? settings.strong : settings.light) : '');
    if (!id || id === 'default') return '宿主默认';
    const choice = (await this.models()).find((m) => m.id === id);
    validate(choice, '指定模型不在当前 DSH 模型目录中，请重新选择。');
    const agent = this.get<Agents>('agents')?.get(session);
    validate(agent?.model?.select, '无法只为当前会话选择模型，已保留全局默认值。');
    const at = id.indexOf('/');
    agent.model.select({ provider: id.slice(0, at), model: id.slice(at + 1) });
    return choice.label;
  }
  async dispatch(
    dir: string,
    kind: Pending['kind'],
    title: string,
    prompt: string,
    settings: EngineeringSettings,
    model: string | undefined,
    signal: AbortSignal,
    created: (sid: string, selection: string) => void,
  ) {
    const c = this.service.options.channel;
    validate(this.canGuard && c?.info().connected, '当前宿主不支持限制工具，无法创建受控会话。');
    validate(!this.closing && !signal.aborted, '操作已取消。');
    const sid = await c.create(dir, '寻迹 · ' + title.slice(0, 64));
    validate(!this.pending.has(sid) && !this.closing && !signal.aborted, '会话冲突或已取消。');
    const presets = this.get<Permissions>('permissionPresets');
    if (kind === 'review' && presets?.names?.includes('read-only'))
      presets.setPreset({ sessionId: sid, preset: 'read-only' });
    const selected = await this.select(sid, settings, title + ' ' + prompt.slice(0, 200), model);
    created(sid, selected);
    return new Promise<string>((resolve, reject) => {
      let settled = false;
      const job: Pending = {
        session: sid,
        dir,
        kind,
        answer: '',
        finish: (err) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          signal.removeEventListener('abort', cancel);
          if (!err) this.pending.delete(sid);
          else void c.cancel(sid).catch(() => {});
          if (err) reject(new InputError(err));
          else resolve(job.answer);
        },
      };
      const cancel = () => job.finish('任务已取消。'),
        timer = setTimeout(() => job.finish('等待 DSH 超时，已请求停止。'), 15 * 60_000);
      this.pending.set(sid, job);
      signal.addEventListener('abort', cancel, { once: true });
      if (signal.aborted || this.closing) {
        cancel();
        return;
      }
      void c.send(sid, prompt, randomUUID(), signal).catch((e) => job.finish(safeText(e.message, 240)));
    });
  }
  event(session: string, type: string, data: Data, seq?: number) {
    if (type === 'request/context' && typeof data.provider === 'string' && typeof data.model === 'string') {
      this.routes.set(session, safeText(data.provider + ' / ' + data.model, 180));
      if (this.routes.size > 400) this.routes.delete(this.routes.keys().next().value!);
    }
    const job = this.pending.get(session);
    if (job) {
      if (type === 'assistant/message') {
        const content = object(data.message).content;
        if (Array.isArray(content)) {
          const text = content
            .map(object)
            .filter((p) => p.type === 'text')
            .map((p) => String(p.text || ''))
            .join('\n')
            .trim();
          if (text) job.answer = safeText(text, 7500);
        }
      }
      if (type === 'turn/end') {
        this.pending.delete(session);
        const reason = object(data.reason);
        const detail = safeText(object(reason.error).message || reason.kind || '未知状态', 310);
        job.finish(
          reason.kind !== 'completed' ? '会话未完成 · ' + detail : job.answer ? '' : '未收到公开答复。',
        );
      }
      return;
    }
    if (type === 'turn/end') {
      if (this.desktopFeatures) this.service.engine.turnEnded(session, Number(data.turn));
      return;
    }
    if (type !== 'workspace/changes' || typeof seq !== 'number') return;
    const read = (attempt: number) => {
      if (this.closing) return;
      try {
        const svc = this.get<Sessions>('workspaceChanges'),
          summary = svc?.summary(session, seq);
        if (!summary) {
          if (attempt < 3) {
            const timer = setTimeout(() => {
              this.waiters.delete(timer);
              read(attempt + 1);
            }, [30, 140, 490][attempt]);
            this.waiters.add(timer);
          }
          return;
        }
        this.service.link?.sync();
        const id = this.project(summary.cwd),
          profile = id ? this.service.profiles.get(id) : undefined;
        if (!id || !profile) return;
        const files = summary.files
          .flatMap((f) => {
            const full = path.resolve(summary.cwd, f.path);
            const rel = slash(path.relative(profile.root, full));
            return underneath(profile.root, full) && !flagged(rel)
              ? [{ path: rel, added: f.added, deleted: f.deleted, binary: f.binary, oversized: f.oversized }]
              : [];
          })
          .slice(0, 100);
        const turn: ChangeTurn = {
          session,
          turn: summary.turn,
          seq,
          at: Date.now(),
          files,
          total: summary.total,
          partial: files.length !== summary.total,
          key: hash(session + '|' + summary.turn + '|' + seq).slice(0, 18),
        };
        this.service.engine.recordTurn(id, turn);
      } catch {
        /* optional host capability, never interrupt the running session */
      }
    };
    queueMicrotask(() => read(0));
  }
  async turnDiff(project: string, turn: ChangeTurn) {
    return (await this.turnPatch(project, turn)).diff;
  }
  async turnPatch(project: string, turn: ChangeTurn) {
    const svc = this.get<Sessions>('workspaceChanges'),
      summary = svc?.summary(turn.session, turn.seq);
    validate(
      svc && summary && this.project(summary.cwd) === project,
      '当前轮次的完整差异已释放，请改用工作区差异。',
    );
    const root = this.service.profiles.get(project)!.root;
    let diff = '',
      partial = turn.partial || summary.total > summary.files.length;
    const signal = AbortSignal.timeout(15000);
    for (const [i, f] of summary.files.entries()) {
      if (i >= 80 || diff.length > 180000) {
        partial = true;
        break;
      }
      const file = path.resolve(summary.cwd, f.path);
      const relative = slash(path.relative(root, file));
      if (
        !underneath(root, file) ||
        restrictPath(relative) ||
        f.binary ||
        f.oversized ||
        /[\n\r\t]/.test(relative)
      ) {
        partial = true;
        continue;
      }
      const item = await svc.diff(turn.session, turn.seq, i, signal).catch(() => undefined);
      if (item?.kind !== 'text' || item.coarse || !item.hunks?.length) {
        partial = true;
        continue;
      }
      let part =
        'diff --git a/' +
        relative +
        ' b/' +
        relative +
        '\n--- ' +
        (item.before === false ? '/dev/null' : 'a/' + relative) +
        '\n+++ ' +
        (item.after === false ? '/dev/null' : 'b/' + relative) +
        '\n';
      for (const h of item.hunks) {
        const oldLines = h.oldLines ?? h.lines.filter((l) => !l.startsWith('+')).length;
        const newLines = h.newLines ?? h.lines.filter((l) => !l.startsWith('-')).length;
        part +=
          '@@ -' +
          h.oldStart +
          ',' +
          oldLines +
          ' +' +
          h.newStart +
          ',' +
          newLines +
          ' @@\n' +
          h.lines.join('\n') +
          '\n';
      }
      if (part.length + diff.length > 180000) {
        partial = true;
        continue;
      }
      diff += part;
    }
    return { diff, partial };
  }
  dispose() {
    this.closing = true;
    for (const t of this.waiters) clearTimeout(t);
    for (const j of this.pending.values()) j.finish('宿主关闭。');
    this.pending.clear();
    this.release?.();
  }
}
