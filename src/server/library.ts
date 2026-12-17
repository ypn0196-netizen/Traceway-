import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';
import { atomic, readState } from './cases';
import { InputError, object, validate } from './input';
import type { Channel, Team } from './team';
import { roleNames, type Strategy } from '../shared/work';
import {
  fields,
  type AnswerKey,
  type Library,
  type Requirement,
  type SourceLine,
  type SpecContent,
  type Thread,
  type Turn,
} from '../shared/discovery';
import { scrub } from '../shared/privacy';
import {
  autoGroup,
  cleanContent,
  collect,
  conversationPrompt,
  cut,
  localDoc,
  nextQuestion,
  parseAI,
  parseTranscript,
  summarize,
} from './requirements';
import { formatRules } from './context';

interface Archive {
  format: 1;
  seq: number;
  threads: Thread[];
  requirements: Requirement[];
}
type Data = Record<string, unknown>;
interface Live {
  abort: AbortController;
  draft: Requirement;
  action: 'draft' | 'talk';
  session: string;
  output: string;
  timer?: NodeJS.Timeout;
}
export interface HistorySource {
  directory?(session: string): Promise<string | undefined>;
  list(root: string): Promise<{ session: string; title: string; updated: number }[]>;
  read(
    root: string,
    session: string,
    before?: number,
  ): Promise<{ turns: Turn[]; cursor?: number; more: boolean }>;
}
const hash = (id: string) => createHash('sha1').update(id).digest('hex').slice(0, 14);
function turn(who: Turn['who'], body: string): Turn {
  return { id: randomUUID(), at: Date.now(), who, body };
}
function saveVersion(req: Requirement, doc: SpecContent, by: Requirement['generatedBy']) {
  req.versions.unshift({ version: req.version, at: req.updated, content: structuredClone(req.content) });
  req.versions.length = Math.min(12, req.versions.length);
  req.version++;
  req.updated = Date.now();
  req.content = doc;
  req.generatedBy = by;
  req.confirmed = undefined;
}
function sameVersion(req: Requirement, v: unknown) {
  validate(v === req.version, '文档版本已变化，请先刷新后再操作。', 409);
}
export class ProjectLibrary {
  private file: string;
  private archive: Archive;
  private chats = new Map<string, Live>();
  private creating = new Set<string>();
  constructor(
    readonly team: Team,
    home: string,
    private invalidate: () => void,
    private source?: HistorySource,
    private channel?: Channel,
  ) {
    this.file = path.join(home, team.book.profile.id + '.library.json');
    team.confirmedRequirement = (id: string) => {
      const doc = this.requirement(id);
      validate(doc.confirmed === doc.version, '这份需求版本还没有确认');
      const c = doc.content;
      return {
        id,
        title: c.title + ' v' + doc.version,
        excerpt: [c.plain, '目标 ' + c.result, '验收 ' + c.checks, '限制 ' + c.limits]
          .join('\n')
          .slice(0, 1600),
      };
    };
    this.archive = readState(this.file, { format: 1, seq: 0, threads: [], requirements: [] });
    validate(
      this.archive.format === 1 &&
        Array.isArray(this.archive.threads) &&
        Array.isArray(this.archive.requirements),
      '无法读取会话与需求记录',
    );
    for (const req of this.archive.requirements)
      if (req.pending) {
        delete req.pending;
        req.error = '服务已恢复，请核对上一轮讨论后再继续。';
      }
  }
  private save() {
    atomic(this.file, this.archive);
    this.invalidate();
  }
  index(): Library {
    const headings = this.archive.threads.map(({ turns, cursor: _c, ...t }) => ({
      ...t,
      count: turns.length,
      excerpt: turns.at(-1)?.body.slice(0, 140) ?? '',
    }));
    return {
      threads: headings.sort((a, b) => Number(b.starred) - Number(a.starred) || b.updated - a.updated),
      groups: [...new Set(headings.map((t) => t.group).filter(Boolean))].sort(),
      requirements: this.archive.requirements
        .map((r) => ({
          id: r.id,
          title: r.content.title,
          version: r.version,
          updated: r.updated,
          confirmed: r.confirmed,
          count: r.content.slices.length,
          linked: r.content.slices.filter((s) => s.taskId).length,
          pending: !!r.pending,
        }))
        .sort((a, b) => b.updated - a.updated),
      canSync: !!this.source && !!this.channel?.info().connected && !this.team.book.profile.demo,
      canChat: !!this.channel?.info().connected,
    };
  }
  thread(id: string) {
    const t = this.archive.threads.find((r) => r.id === id);
    validate(t, '当前项目找不到此会话', 404);
    return t;
  }
  requirement(id: string) {
    const r = this.archive.requirements.find((x) => x.id === id);
    validate(r, '当前项目找不到这份需求', 404);
    return r;
  }
  find(query: string) {
    const key = query.trim().toLowerCase().slice(0, 150);
    return this.archive.threads
      .filter(
        (t) =>
          [t.title, t.group, t.memo, ...t.tags].some((s) => s.toLowerCase().includes(key)) ||
          t.turns.some((m) => m.body.toLowerCase().includes(key)),
      )
      .map((t) => t.id);
  }
  async conversation(data: Data) {
    const action = data.action;
    const root = this.team.book.profile.root;
    if (action === 'import') {
      const turns = parseTranscript(data.text);
      const t: Thread = {
        id: 'chat-' + randomUUID().slice(0, 12),
        title: cut(data.title, 85) || turns[0]!.body.split('\n')[0]!.slice(0, 56),
        source: 'paste',
        updated: Date.now(),
        group: cut(data.group, 38),
        tags: [],
        memo: summarize(turns),
        turns,
        starred: false,
        archived: false,
      };
      this.archive.threads.unshift(t);
      this.save();
      return t;
    }
    if (action === 'sync') {
      validate(this.source && !this.team.book.profile.demo, '请通过 DSH 版接入真实项目后同步。');
      const list = await this.source.list(root);
      const jobs = new Map(
        this.team
          .dashboard()
          .work.flatMap((w) =>
            this.team
              .find(w.id)
              .jobs.flatMap((j) => (j.sessionId ? [[j.sessionId, { id: w.id, job: j }] as const] : [])),
          ),
      );
      for (const s of list) {
        const id = 'host-' + hash(s.session);
        const saved = this.archive.threads.find((t) => t.id === id);
        const role = jobs.get(s.session);
        const name = role ? role.id + ' · ' + roleNames[role.job.role] : s.title;
        if (saved) {
          if (!saved.localTitle && name && (!saved.hostTitle || saved.title === saved.hostTitle))
            saved.title = name;
          saved.hostTitle = name;
          saved.hostTime = s.updated;
          saved.updated = Math.max(saved.updated, s.updated);
          continue;
        }
        this.archive.threads.push({
          id,
          session: s.session,
          source: 'dsh',
          title: name || 'DSH · ' + s.session.slice(0, 8),
          updated: s.updated,
          hostTime: s.updated,
          hostTitle: name,
          group: role ? 'Agent 协作' : '',
          tags: [],
          starred: false,
          archived: false,
          turns: [],
          memo: '',
        });
      }
      this.save();
      return { count: list.length };
    }
    if (action === 'organize') {
      validate(Array.isArray(data.ids) && data.ids.length && data.ids.length <= 300, '请选择需要整理的会话。');
      const items = data.ids.map((id) => this.thread(String(id)));
      for (const t of items) {
        if (typeof data.group === 'string') t.group = cut(data.group, 38);
        if (data.auto === true && !t.group) t.group = autoGroup(t);
        if (typeof data.starred === 'boolean') t.starred = data.starred;
        if (typeof data.archived === 'boolean') t.archived = data.archived;
        if (Array.isArray(data.tags))
          t.tags = [...new Set(data.tags.map((s) => cut(s, 30)).filter(Boolean))].slice(0, 10);
        if (items.length === 1 && cut(data.title, 85) && t.title !== cut(data.title, 85)) {
          t.title = cut(data.title, 85);
          if (t.source === 'dsh') t.localTitle = t.title !== t.hostTitle;
        }
        if (items.length === 1 && typeof data.memo === 'string') t.memo = cut(data.memo, 1600);
      }
      this.save();
      return { count: items.length };
    }
    const t = this.thread(String(data.id));
    if (action === 'read') {
      validate(this.source && t.session, '此会话没有 DSH 历史');
      const older = data.older === true;
      const result = await this.source.read(root, t.session, older ? t.cursor : undefined);
      const byId = new Map([...t.turns, ...result.turns].map((v) => [v.id, v]));
      t.turns = [...byId.values()].sort((a, b) => a.at - b.at || Number(a.id) - Number(b.id)).slice(-480);
      if (!t.imported || older) {
        t.cursor = result.cursor;
        t.more = result.more && t.turns.length < 480;
      }
      t.imported = t.turns.length;
      t.lastSync = Date.now();
      if (!t.memo) t.memo = summarize(t.turns);
      this.save();
      return t;
    }
    if (action === 'summary') {
      t.memo = summarize(t.turns);
      this.save();
      return t;
    }
    throw new InputError('不支持的会话操作');
  }
  create(data: Data) {
    const sources: SourceLine[] = [];
    if (Array.isArray(data.sources))
      for (const ref of data.sources.slice(0, 20)) {
        const v = object(ref),
          thread = this.thread(String(v.thread));
        const m = thread.turns.find((t) => t.id === v.turn);
        validate(m, '所选消息已不在本地记录中，请重新选择');
        sources.push({ ...m, thread: thread.id, title: thread.title, body: m.body.slice(0, 1800) });
      }
    const subject = cut(data.title, 86);
    validate(sources.length || subject, '请写下想法或选择至少一条消息');
    if (!sources.length && cut(data.idea, 1600))
      sources.push({ ...turn('user', cut(data.idea, 1600)), title: '初始想法', thread: '' });
    const answers = collect(sources);
    const content = localDoc(subject, sources, answers);
    const question = nextQuestion(answers);
    const id = 'REQ-' + String(++this.archive.seq).padStart(3, '0');
    const doc: Requirement = {
      id,
      content,
      version: 1,
      updated: Date.now(),
      generatedBy: 'local',
      versions: [],
      sources,
      answers,
      turns: [turn('guide', question ? question[1] : '基础信息已收齐，你可以检查草稿、补充想法或生成新版本。')],
    };
    this.archive.requirements.unshift(doc);
    this.save();
    return doc;
  }
  async modify(id: string, data: Data) {
    const doc = this.requirement(id);
    sameVersion(doc, data.version);
    validate(!this.creating.has(id), '任务正在创建中，请稍候。', 409);
    if (data.action === 'cancel') {
      const live = this.chats.get(id);
      validate(live, '没有正在进行的讨论');
      this.clearLive(live);
      delete doc.session;
      doc.error = '已请求停止本轮讨论。';
      if (live.session)
        await this.channel?.cancel(live.session).catch(() => {
          doc.error = '请在 DSH 中核对当前会话是否停止。';
        });
      this.save();
      return doc;
    }
    validate(!doc.pending, '正在等待 AI 回复，请稍后再编辑。', 409);
    doc.error = undefined;
    const msg = cut(data.text, 2400);
    if (data.action === 'answer') {
      const key = data.key as AnswerKey;
      validate(fields.some((f) => f[0] === key) && msg, '请输入当前问题的答案');
      doc.answers[key] = msg;
      doc.turns.push(turn('user', msg));
      const next = nextQuestion(doc.answers);
      doc.turns.push(turn('guide', next ? next[1] : '五项信息已记录。请生成讨论稿，逐项核对后再确认。'));
    } else if (data.action === 'draft') {
      const generated = localDoc(doc.content.title, doc.sources, doc.answers);
      if (!doc.answers.result && doc.content.result) generated.result = doc.content.result;
      saveVersion(doc, generated, 'local');
    } else if (data.action === 'edit') saveVersion(doc, cleanContent(data.content, doc.content), 'human');
    else if (data.action === 'restore') {
      const past = doc.versions.find((v) => v.version === data.past);
      validate(past, '找不到这个版本');
      saveVersion(doc, structuredClone(past.content), 'human');
    } else if (data.action === 'confirm') {
      validate(
        doc.content.checks !== '待确认' && !doc.content.slices.some((s) => s.acceptance.startsWith('待确认')),
        '请先补充文档和任务的验收条件。',
      );
      doc.confirmed = doc.version;
    } else if (data.action === 'tasks') {
      validate(doc.confirmed === doc.version, '请先确认当前版本，再创建任务。');
      const selected = Array.isArray(data.ids) ? data.ids : [];
      const slices = doc.content.slices.filter((s) => !s.taskId && selected.includes(s.id));
      validate(slices.length, '请选择尚未建立任务的分工');
      this.creating.add(id);
      try {
        for (const s of slices) {
          const strategy: Strategy =
            data.strategy === 'team' ? 'team' : data.strategy === 'ask' ? 'ask' : 'fix';
          const input = {
            origin: doc.sources.flatMap((s) =>
              this.archive.threads
                .filter((t) => t.id === s.thread && t.session)
                .map((t) => ({ session: t.session!, title: t.title })),
            )[0],
            goal:
              '[' + id + ' v' + doc.version + '] ' + s.title + '\n' + s.goal + '\n背景：' + doc.content.plain,
            references: [id],
            acceptance: s.acceptance,
            constraints: doc.content.limits === '待确认' ? '' : doc.content.limits,
            strategy,
          };
          const packet = await this.team.preview(input);
          const w = await this.team.create({ mode: 'external', input, digest: packet.digest });
          s.taskId = w.id;
          this.save();
        }
      } finally {
        this.creating.delete(id);
      }
    } else if (data.action === 'talk' || data.action === 'aiDraft') {
      validate(data.confirm === true && this.channel?.info().connected, '请确认使用已连接的 DSH 会话');
      const mode = data.action === 'talk' ? 'talk' : 'draft';
      if (mode === 'talk') {
        validate(msg, '请输入要讨论的内容');
        doc.turns.push(turn('user', msg));
      }
      const live: Live = {
        abort: new AbortController(),
        draft: doc,
        action: mode,
        session: doc.session || '',
        output: '',
      };
      this.chats.set(id, live);
      doc.pending = { action: mode, at: Date.now() };
      this.save();
      void this.dispatch(live);
    } else throw new InputError('未知的需求操作');
    doc.updated = Date.now();
    if (doc.turns.length > 120) doc.turns = doc.turns.slice(-120);
    this.save();
    return doc;
  }
  private clearLive(live: Live) {
    clearTimeout(live.timer);
    live.abort.abort();
    this.chats.delete(live.draft.id);
    delete live.draft.pending;
  }
  private async dispatch(live: Live) {
    const doc = live.draft;
    const failed = (reason: string) => {
      if (this.chats.get(doc.id) !== live) return;
      this.clearLive(live);
      delete doc.session;
      doc.error = reason;
      this.save();
    };
    live.timer = setTimeout(() => failed('等待回复超时，请检查 DSH 会话。'), 15 * 60_000);
    live.timer.unref();
    try {
      const prompt = conversationPrompt(
        doc,
        live.action,
        formatRules(this.team.forPrompt(doc.content.title + ' ' + doc.content.result, 'guide'), 'guide', 1700),
      );
      if (!live.session)
        live.session = await this.channel!.create(
          this.team.book.profile.root,
          doc.id + ' · 需求讨论 · ' + doc.content.title.slice(0, 38),
        );
      if (this.chats.get(doc.id) !== live) return;
      doc.session = live.session;
      this.save();
      await this.channel!.send(live.session, prompt, randomUUID(), live.abort.signal);
    } catch (err) {
      failed(scrub((err as Error).message) || 'DSH 未能接收本轮讨论');
    }
  }
  owns(session: string) {
    return [...this.chats.values()].some((d) => d.session === session);
  }
  event(session: string, kind: string, data: Data) {
    const live = [...this.chats.values()].find((v) => v.session === session);
    if (!live || !session) return;
    const doc = live.draft;
    if (kind === 'assistant/message') {
      const content = object(data.message).content;
      const text = Array.isArray(content)
        ? content
            .map(object)
            .filter((p) => p.type === 'text')
            .map((p) => p.text)
            .join('\n')
        : '';
      if (text.trim()) live.output = text.trim().slice(0, 24000);
    } else if (kind === 'turn/end') {
      this.clearLive(live);
      try {
        const reason = object(data.reason);
        validate(
          reason.kind === 'completed' && live.output,
          scrub(object(reason.error).message) || '本轮没有完整的公开回复，请重新提问。',
        );
        if (live.action === 'draft') {
          saveVersion(doc, parseAI(live.output), 'dsh');
          doc.turns.push(turn('guide', 'AI 已整理为 v' + doc.version + ' 讨论稿，请核对目标与验收条件。'));
        } else doc.turns.push(turn('assistant', scrub(live.output, 8000)));
      } catch (err) {
        doc.error = (err as Error).message;
      }
      doc.updated = Date.now();
      this.save();
    }
  }
  dispose() {
    for (const live of this.chats.values()) {
      clearTimeout(live.timer);
      live.abort.abort();
    }
    this.chats.clear();
  }
}
