import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { promises as fs } from 'node:fs';
import { object, InputError, validate } from './input';
import { scrub } from '../shared/privacy';
import {
  nativeNames,
  type Directory,
  type NativeAction,
  type NativeThread,
  type DeliveryRecord,
  type HandoffDraft,
  type DockData,
} from '../shared/native';
import type { Traceway } from './service';
import type { Channel } from './team';
import { roleNames, workNames } from '../shared/work';
import type { HistorySource } from './library';

type Body = Record<string, unknown>;
export interface HostSpace {
  id: string;
  title: string;
  path: string;
  sessionIds: readonly string[];
  updatedAt?: string;
}
export interface HostRow {
  sessionId: string;
  cwd?: string;
  running?: boolean;
  blank?: boolean;
  origin?: string;
  updatedAt: number;
  projections?: { values?: { title?: string } };
}
export interface Registry {
  list(): HostSpace[];
  readonly archivedSessionIds: readonly string[];
  readonly pinnedSessionIds: readonly string[];
}
export interface Workspaces {
  create(o: {
    path: string;
  }): Promise<{ created: boolean; workspace: { workspaceId: string; title: string; path: string } }>;
  rename(o: { workspaceId: string; title: string }): Promise<unknown>;
  delete(o: { workspaceId: string }): Promise<unknown>;
  insertBefore(o: { workspaceId: string; beforeWorkspaceId?: string }): Promise<unknown>;
  insertSessionBefore(o: {
    workspaceId: string;
    sessionId: string;
    beforeSessionId?: string;
  }): Promise<unknown>;
  pinSession(o: { sessionId: string }): Promise<unknown>;
  unpinSession(o: { sessionId: string }): Promise<unknown>;
  archiveSession(o: { sessionId: string }): Promise<unknown>;
  unarchiveSession(o: { sessionId: string }): Promise<unknown>;
}
export interface Sessions {
  list(o: {}, signal: AbortSignal): Promise<{ items: HostRow[] }>;
  page(
    o: { address: { kind: 'session'; sessionId: string }; maxMessages: number; beforeSeq?: number },
    signal: AbortSignal,
  ): Promise<{
    records: { event: { seq: number; time: number; type: string; data: Body } }[];
    hasMore: boolean;
  }>;
  create(o: { cwd?: string; workspaceId?: string; sessionId: string }): Promise<{ sessionId: string }>;
  prompt(
    o: { sessionId: string; requestId: string; mode: 'queue'; content: { type: 'text'; text: string }[] },
    signal: AbortSignal,
  ): Promise<{ accepted: boolean }>;
  cancel(o: { sessionId: string }): unknown;
  rename?(o: { sessionId: string; title: string }): Promise<unknown>;
}
export type GetService = <T>(key: string) => T | undefined;
export function sameDir(a: string, b: string) {
  return !!a && !!b && path.isAbsolute(a) && path.isAbsolute(b) && path.relative(a, b) === '';
}
export function underneath(root: string, cwd?: string) {
  if (!cwd || !path.isAbsolute(cwd) || !path.isAbsolute(root)) return false;
  const rel = path.relative(root, cwd);
  return rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel);
}
export function workspaceFor(list: HostSpace[], id: string, cwd?: string) {
  // A registry membership is authoritative. Never silently map a stale registration to a different root.
  const explicit = list.find((w) => w.sessionIds.includes(id));
  if (explicit) return underneath(explicit.path, cwd) ? explicit : undefined;
  return list.filter((w) => underneath(w.path, cwd)).sort((a, b) => b.path.length - a.path.length)[0];
}
function validDirectory(root: string, home: string) {
  validate(
    path.isAbsolute(root) &&
      path.parse(root).root !== root &&
      !sameDir(root, homedir()) &&
      !sameDir(root, home),
    '请选择具体的项目目录，不支持驱动器根目录、用户主目录或寻迹数据目录。',
  );
}
function titleOf(value: unknown) {
  validate(
    typeof value === 'string' && !!value.trim() && value.trim().length <= 100 && !/[\u0000-\u001f]/.test(value),
    '请填写 1 到 100 个字符的名称',
  );
  return value.trim();
}
function hostError(e: unknown): InputError {
  if (e instanceof InputError) return e;
  const raw = object(e),
    desc = String(raw.code || '') + ' ' + String((e as Error)?.message || '');
  if (/name-conflict|already in use/i.test(desc))
    return new InputError('DSH 已有同名项目，请换一个名字。', 409);
  if (/session-active|activity|still running|running work/i.test(desc))
    return new InputError('会话仍有运行中的工作，请等它结束后再操作。', 409);
  if (/archiv/i.test(desc)) return new InputError('会话已归档或不能归档。请先在 DSH 核对状态。', 409);
  if (/not.found|unknown.session/i.test(desc)) return new InputError('DSH 记录已变化，请刷新后重试。', 404);
  return new InputError(
    'DSH 没有完成操作。' + (scrub((e as Error)?.message, 220) || '请检查宿主连接和权限。'),
    502,
  );
}
const known = (row: HostRow) => !!row.cwd && !['subagent', 'side'].includes(row.origin ?? '');
export class DshProjects {
  constructor(private get: GetService) {}
  get registry() {
    return this.get<Registry>('workspaceRegistry');
  }
  get controller() {
    return this.get<Workspaces>('workspaceController');
  }
  get sessions() {
    return this.get<Sessions>('sessionController');
  }
  spaces() {
    const registry = this.registry;
    if (
      !registry?.list ||
      !Array.isArray(registry.archivedSessionIds) ||
      !Array.isArray(registry.pinnedSessionIds)
    )
      return [];
    return registry.list().map((w) => ({
      id: w.id,
      path: w.path,
      title: w.title,
      updatedAt: w.updatedAt,
      sessionIds: [...w.sessionIds],
    }));
  }
  actions(): NativeAction[] {
    const c = this.controller,
      s = this.sessions;
    const has: Record<NativeAction, unknown> = {
      register: c?.create,
      rename: c?.rename,
      remove: c?.delete,
      up: c?.insertBefore,
      down: c?.insertBefore,
      new: s?.create,
      title: s?.rename,
      pin: c?.pinSession,
      unpin: c?.unpinSession,
      archive: c?.archiveSession,
      restore: c?.unarchiveSession,
      earlier: c?.insertSessionBefore,
      later: c?.insertSessionBefore,
    };
    return (Object.keys(has) as NativeAction[]).filter((k) => typeof has[k] === 'function');
  }
  async rows() {
    const s = this.sessions;
    validate(s?.list, 'DSH 会话服务尚未就绪。', 503);
    return (await s.list({}, AbortSignal.timeout(12000))).items.filter(known);
  }
  async target(session: string) {
    const row = (await this.rows()).find((x) => x.sessionId === session);
    validate(row?.cwd, '当前会话不在可用列表中，请从 DSH 重新打开。', 404);
    const spaces = this.spaces();
    const w = workspaceFor(spaces, session, row.cwd);
    validate(
      !spaces.some((s) => s.sessionIds.includes(session)) || w,
      '当前会话的工作目录与 DSH 项目不一致。',
      409,
    );
    return {
      root: w?.path ?? row.cwd,
      workspace: w?.id,
      title: w?.title,
      sessionTitle: scrub(row.projections?.values?.title, 130),
      running: !!row.running,
    };
  }
  async threads(root: string, includeBlank = true): Promise<NativeThread[]> {
    const rows = await this.rows();
    const spaces = this.spaces(),
      workspace = spaces.find((w) => sameDir(w.path, root));
    const archived = new Set(this.registry?.archivedSessionIds ?? []),
      pinned = new Set(this.registry?.pinnedSessionIds ?? []);
    const membership = new Map<string, HostSpace>();
    for (const w of spaces) for (const id of w.sessionIds) membership.set(id, w);
    const order = new Map(workspace?.sessionIds.map((s, i) => [s, i]) ?? []);
    const pinOrder = new Map([...pinned].map((id, i) => [id, i]));
    const result: NativeThread[] = [];
    for (const row of rows) {
      if ((!includeBlank && row.blank) || !underneath(root, row.cwd)) continue;
      const owner = membership.get(row.sessionId) ?? workspaceFor(spaces, row.sessionId, row.cwd);
      if (owner && !sameDir(root, owner.path)) continue;
      result.push({
        session: row.sessionId,
        title: scrub(row.projections?.values?.title, 150) || (row.blank ? '新会话' : '未命名会话'),
        updated: row.updatedAt,
        archived: archived.has(row.sessionId),
        pinned: pinned.has(row.sessionId),
        running: !!row.running,
        blank: !!row.blank,
        workspace: membership.get(row.sessionId)?.id,
      });
    }
    const rank = (id: string) => pinOrder.get(id) ?? (order.get(id) ?? 100000) + pinned.size;
    return result.sort(
      (a, b) =>
        Number(a.archived) - Number(b.archived) || rank(a.session) - rank(b.session) || b.updated - a.updated,
    );
  }
  async read(root: string, session: string, before?: number) {
    validate(
      (await this.threads(root)).some((t) => t.session === session),
      '此会话不再属于当前项目，已停止读取。',
    );
    const page = await this.sessions!.page(
      {
        address: { kind: 'session', sessionId: session },
        maxMessages: 60,
        ...(before !== undefined ? { beforeSeq: before } : {}),
      },
      AbortSignal.timeout(15000),
    );
    const turns = [];
    for (const { event } of page.records) {
      if (!event || !['user/message', 'assistant/message'].includes(event.type)) continue;
      const human = event.type === 'user/message';
      const msg = human ? event.data : object(event.data.message);
      if (human && object(msg.source).kind !== 'user') continue;
      if (!Array.isArray(msg.content)) continue;
      const body = scrub(
        msg.content
          .map(object)
          .filter((p) => p.type === 'text')
          .map((p) => p.text)
          .join('\n'),
        6000,
      );
      if (body)
        turns.push({
          id: String(event.seq),
          at: event.time,
          who: human ? ('user' as const) : ('assistant' as const),
          body,
        });
    }
    const cursor = page.records.find((r) => Number.isInteger(r.event?.seq))?.event?.seq;
    return { turns, cursor, more: !!page.hasMore && cursor !== undefined && cursor !== before };
  }
  history(): HistorySource {
    return {
      list: (root) => this.threads(root, false),
      read: (root, s, b) => this.read(root, s, b),
      directory: async (session) => (await this.target(session)).root,
    };
  }
  async newSession(root: string, requestId = randomUUID() as string, title?: string) {
    const space = this.spaces().find((w) => sameDir(w.path, root));
    const s = this.sessions;
    validate(s?.create, '当前宿主没有会话控制服务');
    const created = await s.create({
      ...(space ? { workspaceId: space.id } : { cwd: root }),
      sessionId: requestId,
    });
    validate(created.sessionId, '宿主未返回会话编号');
    if (title && created.sessionId === requestId && s.rename) {
      try {
        await s.rename({ sessionId: created.sessionId, title: scrub(title, 78) });
      } catch {
        /* Some profiles omit session-title support. The task itself is still named. */
      }
    }
    return created.sessionId;
  }
}
export function projectKey(root: string) {
  const normalized = path.resolve(root);
  const key = process.platform === 'win32' ? normalized.toLowerCase() : normalized;
  return 'p-' + createHash('sha256').update(key).digest('hex').slice(0, 14);
}
export class DshLink {
  private drafts: HandoffDraft[] = [];
  private receipts = new Map<string, DeliveryRecord>();
  private requests = new Map<string, { hash: string; session: string; pending: Promise<DeliveryRecord> }>();
  private tracked = new Map<string, DeliveryRecord>();
  private tail: Promise<unknown> = Promise.resolve();
  private lastCatalog = '';
  private visible = new Set<string>();
  companion = false;
  constructor(
    private service: Traceway,
    readonly native: DshProjects,
    private channel: Channel,
    private changed: () => void,
  ) {}
  // Enumerating DSH metadata never scans source or reads conversation bodies.
  sync() {
    this.recent();
    const spaces = this.native.spaces();
    const catalog = JSON.stringify(
      spaces
        .map((w) => [w.id, w.path, w.title, w.sessionIds, w.updatedAt])
        .concat([
          [...(this.native.registry?.pinnedSessionIds ?? [])],
          [...(this.native.registry?.archivedSessionIds ?? [])],
        ]),
    );
    if (this.lastCatalog === catalog) return spaces;
    const visible = new Set<string>();
    for (const w of spaces) {
      try {
        validDirectory(w.path, this.service.home);
      } catch {
        continue;
      }
      const key = projectKey(w.path);
      visible.add(key);
      const p = this.service.profiles.get(key);
      if (p) {
        p.nativeId = w.id;
        p.nativeTitle = w.title;
        if (p.discovered) p.title = w.title;
      } else
        this.service.profiles.set(key, {
          id: key,
          root: w.path,
          title: w.title,
          nativeTitle: w.title,
          nativeId: w.id,
          demo: false,
          discovered: true,
        });
    }
    for (const key of this.visible) {
      if (visible.has(key)) continue;
      const p = this.service.profiles.get(key);
      if (!p) continue;
      delete p.nativeTitle;
      delete p.nativeId;
      if (p.discovered && !this.service.books.has(key)) this.service.profiles.delete(key);
      else if (p.discovered) p.detached = true;
    }
    for (const key of visible) {
      const p = this.service.profiles.get(key);
      if (p) delete p.detached;
    }
    const prior = this.lastCatalog;
    this.visible = visible;
    this.lastCatalog = catalog;
    if (!this.service.profiles.has(this.service.defaultProject)) this.service.defaultProject = 'playground';
    if (prior) this.changed();
    return spaces;
  }
  async directory(project?: string): Promise<Directory> {
    try {
      const spaces = this.sync();
      const selected = project ? this.service.profiles.get(project) : undefined;
      const sessions =
        selected && !selected.demo && !selected.detached ? await this.native.threads(selected.root) : [];
      if (selected && sessions.length) {
        const team = this.service.teams.get(selected.id);
        if (team) {
          const jobs = new Map(
            team
              .dashboard()
              .work.flatMap((w) =>
                team
                  .find(w.id)
                  .jobs.flatMap((j) =>
                    j.sessionId ? [[j.sessionId, { role: roleNames[j.role], task: w.id }] as const] : [],
                  ),
              ),
          );
          for (const s of sessions) Object.assign(s, jobs.get(s.session));
        }
      }
      return {
        enabled: !!this.native.registry,
        selected: selected?.nativeId,
        actions: this.native.actions(),
        companion: this.companion,
        sessions,
        items: spaces.map((w) => {
          const key = projectKey(w.path);
          return {
            id: w.id,
            title: w.title,
            path: w.path,
            count: w.sessionIds.length,
            project: this.visible.has(key) ? key : undefined,
            updated: Date.parse(w.updatedAt ?? '') || 0,
          };
        }),
      };
    } catch (e) {
      throw hostError(e);
    }
  }
  async target(session: string) {
    const target = await this.native.target(session);
    this.sync();
    const profile = [...this.service.profiles.values()]
      .filter(
        (p) =>
          !p.demo &&
          !p.detached &&
          (target.workspace ? p.nativeId === target.workspace : underneath(p.root, target.root)),
      )
      .sort((a, b) => b.root.length - a.root.length)[0];
    return { ...target, id: profile?.id, session };
  }
  async manage(raw: Body) {
    const call = async () => {
      const action = raw.action as NativeAction;
      validate(
        Object.hasOwn(nativeNames, action) && this.native.actions().includes(action),
        '宿主不支持这个动作。',
      );
      validate(raw.confirm === true, '请确认更改 DSH 中的记录。', 409);
      const c = this.native.controller;
      if (action === 'register') {
        validate(c, '当前宿主没有工作区服务');
        const requested = String(raw.path || '')
          .trim()
          .replace(/^"(.*)"$/, '$1');
        validDirectory(requested, this.service.home);
        const dir = await fs.realpath(requested).catch(() => '');
        validate(dir && (await fs.stat(dir)).isDirectory(), '请选择已经存在的目录。');
        validDirectory(dir, this.service.home);
        const added = await c.create({ path: dir });
        this.sync();
        this.changed();
        return {
          workspace: added.workspace.workspaceId,
          project: projectKey(added.workspace.path),
          created: added.created,
        };
      }
      const spaces = this.sync();
      const space = spaces.find((w) => w.id === raw.workspace);
      validate(space, '这个 DSH 项目已移除，请刷新。', 409);
      const workspaceId = space.id;
      validate(raw.path === space.path, '项目目录已变化，请重新确认。', 409);
      const key = projectKey(space.path);
      const before = (ids: readonly string[], id: string, up: boolean) => {
        const i = ids.indexOf(id);
        validate(i >= 0 && (up ? i > 0 : i < ids.length - 1), '当前位置无法继续移动。', 409);
        return ids[up ? i - 1 : i + 2];
      };
      let session: string | undefined;
      if (action === 'rename') {
        validate(raw.expectedTitle === space.title, '项目标题已变化，请刷新后重试。', 409);
        await c!.rename({ workspaceId, title: titleOf(raw.title) });
      } else if (action === 'remove') {
        validate(raw.title === space.title, '请输入当前完整项目名称以确认移除。');
        const busy = (await this.native.threads(space.path)).some((t) => t.running);
        validate(!busy, '项目有正在运行的会话，不能移除。', 409);
        const team = this.service.teams.get(key);
        validate(
          !team
            ?.dashboard()
            .work.some((w) => w.mode === 'dsh' && ['ready', 'running', 'blocked'].includes(w.state)),
          '项目仍有未结束的 DSH 协作任务。',
          409,
        );
        await c!.delete({ workspaceId });
      } else if (action === 'up' || action === 'down') {
        const anchor = before(
          spaces.map((w) => w.id),
          space.id,
          action === 'up',
        );
        await c!.insertBefore({ workspaceId, ...(anchor ? { beforeWorkspaceId: anchor } : {}) });
      } else if (action === 'new') {
        session = await this.native.newSession(space.path);
      } else {
        const row = (await this.native.threads(space.path)).find((t) => t.session === raw.session);
        validate(row, '当前会话不属于所选项目或已经移走。', 409);
        const sessionId = row.session;
        session = sessionId;
        if (action === 'title') {
          validate(raw.expectedTitle === row.title, 'DSH 会话标题已变化，请刷新。', 409);
          validate(!row.archived, '请先恢复会话。');
          await this.native.sessions!.rename!({ sessionId, title: titleOf(raw.title) });
        } else if (action === 'archive') {
          validate(!row.running, '会话正在运行，不能归档。', 409);
          await c!.archiveSession({ sessionId });
        } else if (action === 'restore') await c!.unarchiveSession({ sessionId });
        else if (action === 'pin') {
          validate(!row.archived, '请先恢复会话。');
          await c!.pinSession({ sessionId });
        } else if (action === 'unpin') await c!.unpinSession({ sessionId });
        else {
          validate(
            !row.pinned && !row.archived && row.workspace === workspaceId,
            '只能移动当前工作区中的普通会话。',
          );
          const ordered = (await this.native.threads(space.path)).filter(
            (t) => t.workspace === workspaceId && !t.pinned && !t.archived,
          );
          const anchor = before(
            ordered.map((t) => t.session),
            sessionId,
            action === 'earlier',
          );
          await c!.insertSessionBefore({
            workspaceId,
            sessionId,
            ...(anchor ? { beforeSessionId: anchor } : {}),
          });
        }
      }
      this.sync();
      this.changed();
      return { workspace: workspaceId, project: key, session };
    };
    const pending = this.tail.then(call, call);
    this.tail = pending.catch(() => {});
    try {
      return await pending;
    } catch (e) {
      throw hostError(e);
    }
  }
  private async validateTarget(project: string, session: string, send = false) {
    this.sync();
    const p = this.service.profiles.get(project);
    validate(p && !p.demo && !p.detached, '请先选择可用的真实项目。');
    const row = (await this.native.threads(p.root)).find((t) => t.session === session);
    validate(row && !row.archived, '目标会话已归档、移走或不在该项目中。', 409);
    validate(
      !this.service.teams.get(project)?.owns(session) && !this.service.libraries.get(project)?.owns(session),
      '任务或需求讨论正在使用该会话，请稍后再继续。',
      409,
    );
    if (send) validate(!row.running && !this.tracked.has(session), '会话正在运行，请等本轮结束后再发送。', 409);
    return row;
  }
  private recent() {
    const min = Date.now() - 30 * 60_000;
    this.drafts = this.drafts.filter((d) => d.at > min).slice(0, 40);
    for (const [id, r] of this.receipts)
      if (r.at < min) {
        this.receipts.delete(id);
        this.requests.delete(id);
        if (this.tracked.get(r.session) === r) this.tracked.delete(r.session);
      }
  }
  async deliver(project: string, body: Body) {
    this.recent();
    const session = String(body.session || ''),
      content = String(body.text || '').trim(),
      title = scrub(body.title, 110) || '项目资料';
    validate(content.length > 0 && content.length <= 24000, '交接内容需为 1 至 24000 个字符。');
    validate(body.kind === 'draft' || body.kind === 'send', '请选择暂存或发送。');
    if (body.kind === 'draft') {
      validate(this.companion, '此宿主没有可用的原生草稿入口，请复制或直接发到会话。');
      await this.validateTarget(project, session);
      const draft = { id: randomUUID(), title, session, project, text: content, at: Date.now() };
      this.drafts.unshift(draft);
      this.recent();
      this.changed();
      return { draft: draft.id };
    }
    validate(body.confirm === true, '请先确认交给哪个 DSH 会话。', 409);
    const id = String(body.requestId || '');
    validate(/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id), '请使用有效的发送编号。');
    const hash = createHash('sha256')
      .update(JSON.stringify([project, session, content]))
      .digest('hex');
    const prior = this.requests.get(id);
    if (prior) {
      validate(prior.hash === hash, '请使用新的发送编号。', 409);
      return prior.pending;
    }
    const pending = this.send(id, project, session, content);
    this.requests.set(id, { hash, session, pending });
    try {
      return await pending;
    } catch (e) {
      if (!this.receipts.has(id)) this.requests.delete(id);
      throw hostError(e);
    }
  }
  private async send(id: string, project: string, session: string, content: string) {
    const row = await this.validateTarget(project, session, true);
    validate(!this.tracked.has(session), '该会话已经有一条发送中的请求。', 409);
    const r: DeliveryRecord = { id, session, project, title: row.title, at: Date.now(), state: 'queued' };
    this.receipts.set(id, r);
    this.tracked.set(session, r);
    this.changed();
    try {
      await this.channel.send(session, content, id, AbortSignal.timeout(18000));
    } catch (e) {
      if (r.state === 'queued') {
        r.state = 'uncertain';
        r.reason = hostError(e).message;
        this.tracked.delete(session);
      }
    }
    this.changed();
    return r;
  }
  receipt(project: string, id: string) {
    this.recent();
    const r = this.receipts.get(id);
    validate(r && r.project === project, '未找到本次交接记录，请在 DSH 核对会话。', 404);
    return r;
  }
  event(session: string, kind: string, data: Body) {
    const r = this.tracked.get(session);
    if (!r) return;
    if (kind === 'user/message' && object(data.source).rpcId === r.id) r.state = 'running';
    else if (r.state === 'running' && kind === 'assistant/message') {
      const content = object(data.message).content;
      if (Array.isArray(content)) {
        const publicText = content
          .map(object)
          .filter((c) => c.type === 'text')
          .map((c) => c.text)
          .join('\n');
        if (publicText.trim()) r.output = scrub(publicText, 8000);
      }
    } else if (r.state === 'running' && kind === 'turn/end') {
      const reason = object(data.reason);
      r.finished = Date.now();
      r.state = reason.kind === 'completed' ? 'done' : 'failed';
      if (r.state === 'failed')
        r.reason = scrub(object(reason.error).message, 380) || String(reason.kind || '会话未完成');
      this.tracked.delete(session);
    } else return;
    this.changed();
  }
  async dock(session: string): Promise<DockData> {
    this.recent();
    const where = await this.target(session);
    const url = this.service.url + '/#session=' + encodeURIComponent(session);
    const data: DockData = {
      session,
      workspace: where.title || path.basename(where.root),
      project: where.id,
      url,
      cards: [],
      running: where.running,
    };
    if (!where.id) return data;
    const id = where.id;
    const book = await this.service.book(id);
    for (const draft of this.drafts.filter((d) => d.session === session && d.project === id)) {
      data.cards.push({
        type: 'draft',
        ref: draft.id,
        title: draft.title,
        detail: '当前会话待插入 · 30 分钟内有效',
        quote: draft.text,
      });
    }
    for (const t of book.list().filter((t) => !['resolved', 'muted'].includes(t.state))) {
      data.cards.push({
        type: 'issue',
        ref: t.id,
        title: t.title,
        detail: t.level + ' · ' + (t.file || '待定位') + ' · ' + t.count + ' 次',
        quote: '#' + t.id,
      });
    }
    for (const d of this.service.libraries.get(id)!.index().requirements) {
      data.cards.push({
        type: 'requirement',
        ref: d.id,
        title: d.title,
        detail: 'v' + d.version + ' · ' + (d.confirmed === d.version ? '已确认' : '讨论稿'),
        quote: '#' + d.id,
      });
    }
    for (const w of this.service.teams.get(id)!.dashboard().work) {
      data.cards.push({
        type: 'work',
        ref: w.id,
        title: w.title,
        detail: workNames[w.state] + ' · ' + w.done + '/' + w.total + ' 已交付',
        quote: '#' + w.id,
      });
    }
    data.cards.push({
      type: 'brief',
      ref: '项目进展',
      title: '继续开发 · 帮我接上上次的工作',
      detail: '已确认需求、未完成任务、问题与改动',
      quote: '请结合 #项目进展，先列出最重要的阻塞点、相关文件和下一步建议。暂不修改代码。',
    });
    const related = (await this.native.threads(book.profile.root, false)).filter(
      (t) => t.session !== session && !t.archived,
    );
    for (const chat of related)
      data.cards.push({
        type: 'chat',
        ref: chat.session,
        title: chat.title,
        detail:
          (chat.pinned ? '已置顶 · ' : '') +
          (chat.running ? '运行中 · ' : '') +
          new Date(chat.updated).toLocaleString('zh-CN', { hour12: false }),
        quote: '',
      });
    return data;
  }
  async excerpt(session: string, from: string) {
    validate(from && from !== session, '请选择本项目中的另一条会话。');
    const current = await this.target(session);
    validate(current.id && this.service.profiles.has(current.id), '此会话未接入项目。');
    const project = this.service.profiles.get(current.id)!;
    const other = (await this.native.threads(project.root, false)).find((t) => t.session === from);
    validate(other && !other.archived, '来源会话不在本项目中，或已归档。', 409);
    const page = await this.native.read(project.root, from);
    return {
      title: other.title,
      turns: page.turns.slice(-8).map((t) => ({ ...t, body: t.body.slice(0, 1500) })),
    };
  }
  consume(session: string, id: string) {
    this.drafts = this.drafts.filter((d) => d.session !== session || d.id !== id);
    this.changed();
  }
}
