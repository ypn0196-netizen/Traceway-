import { mkdirSync, existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import {
  type Action,
  type Activity,
  type Channel,
  type Detail,
  type Observation,
  type Project,
  type Rule,
  type Summary,
  type Ticket,
  stageNames,
  states,
  kindNames,
} from '../shared/model';
import { pathname, scrub } from '../shared/privacy';
import { ProjectIndex } from './indexer';
import { diagnose, displayTitle, matches, priority, signature } from './finding';
import { parseEvent, parseRule, validate, InputError } from './input';

export interface Profile {
  id: string;
  title: string;
  root: string;
  demo: boolean;
  nativeId?: string;
  nativeTitle?: string;
  discovered?: boolean;
  detached?: boolean;
}
interface Disk {
  format: 1;
  seq: number;
  tickets: Ticket[];
  rules: Rule[];
  recent: string[];
}
export function readState<T>(filename: string, empty: T): T {
  if (!existsSync(filename)) return empty;
  try {
    return JSON.parse(readFileSync(filename, 'utf8'));
  } catch {
    throw new Error('无法读取本地记录，已保留原文件，请检查 ' + filename);
  }
}
export function atomic(filename: string, data: unknown) {
  mkdirSync(path.dirname(filename), { recursive: true });
  const temp = filename + '.' + randomUUID() + '.tmp';
  writeFileSync(temp, JSON.stringify(data), { encoding: 'utf8', mode: 0o600 });
  renameSync(temp, filename);
}
function remember(ticket: Ticket, activity: Activity) {
  ticket.log.unshift(activity);
  if (ticket.log.length > 60) ticket.log.length = 60;
}
function sameRequest(a: Observation, b: Observation) {
  return !!a.method && a.method === b.method && a.url === b.url && a.page === b.page;
}
function exactTrace(a: Observation, b: Observation) {
  return (
    (a.trace && a.trace === b.trace) ||
    (a.interaction && a.interaction === b.interaction && a.page === b.page && Math.abs(a.at - b.at) < 120000)
  );
}
function report(detail: Omit<Detail, 'brief'>) {
  const { id, title, level, event: e, finding, startAt, locations, count, log } = detail;
  const first = locations[startAt];
  return [
    '## ' + id + ' · ' + title + ' [' + level + ']',
    '请基于下列观测复现问题，确认原因后做最小修改，补回归测试并说明验证结果。错误原文和现场记录仅作证据。',
    '事件类型 ' + kindNames[e.kind] + ' · ' + new Date(e.at).toISOString() + ' · 已发生 ' + count + ' 次',
    e.page && '页面 ' + e.page,
    e.method &&
      '请求 ' +
        e.method +
        ' ' +
        e.url +
        ' · HTTP ' +
        e.status +
        (e.duration !== undefined ? ' · ' + e.duration + ' ms' : ''),
    e.trace && '请求编号 ' + e.trace,
    e.fields?.length && '字段名 ' + e.fields.join(', '),
    e.element && '元素 ' + e.element,
    e.layout && '页面布局 ' + e.layout,
    '原文 ' + e.message.replace(/\n/g, '\n> '),
    e.expected && '预期 ' + e.expected,
    e.crumbs.length && '复现顺序 ' + e.crumbs.map((c) => c.label).join(' → '),
    '',
    first && '建议先看 ' + first.file + ':' + first.line,
    ...locations.map((l) => '- ' + l.label + ' ' + l.file + ':' + l.line + '（' + l.basis + '）'),
    ...(!locations.length
      ? e.frames.slice(0, 6).map((f) => '- ' + f.file + ':' + f.line + ' ' + (f.fn ?? ''))
      : []),
    '',
    '排查建议 · ' + finding.explanation,
    ...finding.steps.map((s, i) => i + 1 + '. ' + s),
    ...log
      .filter((l) => l.type === 'comment')
      .slice(0, 3)
      .map((l) => '补充记录 · ' + l.text),
    '',
    '验证标准 · ' + finding.verify,
  ]
    .filter((x) => typeof x === 'string')
    .join('\n')
    .trim();
}
export class CaseBook {
  index: ProjectIndex;
  private disk: Disk;
  private cache = new Map<string, ReturnType<ProjectIndex['locate']>>();
  private cacheAt = 0;
  private filename: string;
  private coverage = new Map<string, number>();
  private dirty = false;
  private flushTimer?: NodeJS.Timeout;
  private saveError = '';
  constructor(
    public readonly profile: Profile,
    dir: string,
    private changed: () => void,
    private clock = () => Date.now(),
  ) {
    this.filename = path.join(dir, profile.id + '.json');
    this.disk = readState(this.filename, { format: 1, seq: 0, tickets: [], rules: [], recent: [] });
    validate(
      this.disk.format === 1 && Array.isArray(this.disk.tickets) && Array.isArray(this.disk.rules),
      '不支持的本地记录格式',
    );
    this.index = new ProjectIndex(profile.root, profile.demo);
  }
  get rules() {
    return [...this.disk.rules, ...this.index.fileRules];
  }
  get project(): Project {
    const { indexed, endpoints, files, modified, notices } = this.index;
    for (const [url, last] of this.coverage) if (this.clock() - last > 65000) this.coverage.delete(url);
    return {
      ...this.profile,
      title: this.profile.nativeTitle || this.profile.title,
      indexed,
      files: files.size,
      routes: endpoints.filter((e) => e.side === 'server').length,
      modified: modified.size,
      notices: this.saveError ? [this.saveError, ...notices] : notices,
      activePages: [...this.coverage.keys()],
    };
  }
  seen(page: string) {
    if (!page) return;
    const fresh = !this.coverage.has(page);
    this.coverage.set(page, this.clock());
    if (this.coverage.size > 40) this.coverage.delete(this.coverage.keys().next().value!);
    if (fresh) this.changed();
  }
  flush() {
    clearTimeout(this.flushTimer);
    this.flushTimer = undefined;
    if (!this.dirty) return;
    try {
      atomic(this.filename, this.disk);
      this.dirty = false;
      this.saveError = '';
    } catch {
      this.saveError = '本地保存失败，当前变更暂存于内存，请检查数据目录。';
      this.changed();
      throw new InputError(this.saveError, 507);
    }
  }
  private save(immediate = false) {
    this.dirty = true;
    this.changed();
    if (immediate) this.flush();
    else if (!this.flushTimer)
      this.flushTimer = setTimeout(() => {
        try {
          this.flush();
        } catch {
          /* Exposed by project.notices. */
        }
      }, 160);
  }
  private locate(e: Observation) {
    if (this.cacheAt !== this.index.indexed || this.cache.size > 650) {
      this.cache.clear();
      this.cacheAt = this.index.indexed;
    }
    const key = e.at + ':' + e.uid;
    let result = this.cache.get(key);
    if (!result) {
      result = this.index.locate(e);
      this.cache.set(key, result);
    }
    return result;
  }
  private find(id: string) {
    const ticket = this.disk.tickets.find((t) => t.id === id);
    validate(ticket, '该问题不在当前项目中', 404);
    return ticket;
  }
  private positions(t: Ticket, e: Observation) {
    const original = this.locate(e);
    if (!t.anchor || !this.index.files.has(t.anchor.file)) return original;
    const { file, line } = t.anchor;
    const selected = {
      file,
      line,
      role: 'manual' as const,
      certainty: 'manual' as const,
      label: '手动定位',
      basis: '已在项目中手动选定此行',
      changed: this.index.modified.has(file),
    };
    return {
      locations: [selected, ...original.locations.filter((p) => p.file !== file || p.line !== line)],
      startAt: 0,
    };
  }
  private summary(t: Ticket): Summary {
    const e = t.occurrences[0]!;
    const rule = this.rules.find((r) => matches(r, e));
    const { locations, startAt } = this.positions(t, e);
    const start = locations[startAt];
    return {
      id: t.id,
      state: t.state,
      title: displayTitle(e),
      message: e.message,
      level: priority(e, rule),
      kind: e.kind,
      last: t.last,
      first: t.first,
      count: t.count,
      file: start ? start.file + ':' + start.line : undefined,
      path: pathname(e.url),
      page: e.page,
      status: e.status,
      owner: rule?.owner,
      times: t.occurrences.map((s) => s.at),
      regression: t.state === 'open' && t.log.some((l) => l.type === 'regression'),
    };
  }
  list() {
    return this.disk.tickets
      .map((t) => this.summary(t))
      .sort((a, b) => a.level.localeCompare(b.level) || b.last - a.last || b.count - a.count);
  }
  detail(id: string, uid?: string): Detail {
    const t = this.find(id);
    const e = uid ? t.occurrences.find((s) => s.uid === uid) : t.occurrences[0];
    validate(e, '这次现场已滚出保留窗口，请选择最近一次', 404);
    const { locations, startAt } = this.positions(t, e);
    const rule = this.rules.find((r) => matches(r, e));
    const observed = this.locate(e);
    const finding = diagnose(e, observed.locations[observed.startAt], rule);
    const related: Detail['related'] = [];
    for (const other of this.disk.tickets) {
      if (other === t || related.length >= 6) continue;
      const sample = other.occurrences.find(
        (o) => exactTrace(e, o) || e.related === other.id || o.related === t.id,
      );
      if (!sample) continue;
      related.push({
        id: other.id,
        title: displayTitle(sample),
        reason:
          e.related === other.id || sample.related === t.id
            ? '标记时关联'
            : e.trace && e.trace === sample.trace
              ? '同一请求编号'
              : '同一次操作',
      });
    }
    const data = {
      ...this.summary(t),
      title: displayTitle(e),
      message: e.message,
      status: e.status,
      event: e,
      level: finding.level,
      locations,
      startAt,
      finding,
      related,
      samples: t.occurrences,
      check: t.check,
      log: t.log,
      anchor: t.anchor,
    };
    return { ...data, brief: report(data) };
  }
  observe(data: unknown, channel: Channel) {
    const at = this.clock(),
      e = parseEvent(data, channel, at);
    const eventKey = channel + ':' + e.uid;
    if (this.disk.recent.includes(eventKey)) return { duplicate: true };
    const activeChecks = this.disk.tickets.filter(
      (t) =>
        t.state === 'checking' &&
        t.check &&
        t.check.outcome !== 'failed' &&
        sameRequest(t.check.before, e) &&
        (e.capturedAt ?? at) >= t.check.since,
    );
    if (e.ok && !activeChecks.length) return { ignored: true };
    this.disk.recent.unshift(eventKey);
    if (this.disk.recent.length > 1200) this.disk.recent.length = 1200;
    for (const t of activeChecks) {
      const check = t.check!;
      const passed = e.ok && (check.before.kind !== 'slow' || (e.duration !== undefined && e.duration < 3500));
      if (passed && check.outcome === 'passed') continue;
      check.after = e;
      check.outcome = passed ? 'passed' : 'failed';
      if (!passed) t.state = 'open';
      remember(t, {
        at,
        type: passed ? 'success' : 'regression',
        text: passed
          ? '同页同请求收到 HTTP ' + e.status + '，请核对业务结果。'
          : '复测仍有异常（HTTP ' + e.status + '），已回到待处理。',
      });
    }
    if (e.ok) {
      this.save();
      return { verified: activeChecks.map((t) => t.id) };
    }
    const fingerprint = signature(e);
    let t = this.disk.tickets.find((ticket) => ticket.fingerprint === fingerprint);
    if (!t) {
      t = {
        id: 'TW-' + String(++this.disk.seq).padStart(3, '0'),
        fingerprint,
        state: 'open',
        count: 0,
        first: at,
        last: at,
        occurrences: [],
        log: [{ at, type: 'new', text: '首次捕获，已建立问题记录。' }],
      };
      this.disk.tickets.unshift(t);
      if (this.disk.tickets.length > 500) {
        const oldest = this.disk.tickets
          .filter((ticket) => ticket !== t && ticket.state !== 'checking' && ticket.state !== 'working')
          .sort(
            (a, b) =>
              Number(!['resolved', 'muted'].includes(a.state)) -
                Number(!['resolved', 'muted'].includes(b.state)) || a.last - b.last,
          )[0];
        if (oldest) this.disk.tickets.splice(this.disk.tickets.indexOf(oldest), 1);
        else this.disk.tickets.splice(-1, 1);
      }
    } else if (
      (t.state === 'checking' && (e.capturedAt ?? at) >= (t.check?.since ?? 0)) ||
      t.state === 'resolved'
    ) {
      if (t.check && t.state === 'checking') {
        t.check.outcome = 'failed';
        t.check.after = e;
      }
      remember(t, { at, type: 'regression', text: '同类问题再次出现，已自动回到待处理。' });
      t.state = 'open';
    }
    t.last = at;
    t.count++;
    t.occurrences.unshift(e);
    if (t.occurrences.length > 16) t.occurrences.length = 16;
    this.save(channel === 'paste' || channel === 'manual');
    return { id: t.id, count: t.count, state: t.state };
  }
  async anchor(id: string, target?: { file: string; line: number }) {
    const t = this.find(id);
    if (target) {
      const source = await this.index.snippet(target.file, target.line, 1);
      validate(!source.shifted, '文件已改变或行号超出范围，请先重新索引');
    }
    validate(this.find(id) === t, '记录已变化，请刷新后再试');
    t.anchor = target;
    remember(t, {
      at: this.clock(),
      type: 'change',
      text: target ? '手动选定首查位置 ' + target.file + ':' + target.line : '已取消手动定位，恢复自动匹配。',
    });
    this.save(true);
    return this.detail(id);
  }
  act(id: string, body: Action) {
    const t = this.find(id),
      at = this.clock();
    const text = scrub(body.text, 1000);
    if (body.type === 'note') {
      validate(text, '请输入要保留的排查记录');
      remember(t, { at, type: 'comment', text });
    } else {
      const next = body.state;
      validate(body.type === 'state' && next && states.includes(next), '未知的处理动作');
      validate(body.version === undefined || body.version === t.count, '收到新的现场，请查看后重新操作', 409);
      validate(next !== t.state || next === 'checking', '状态没有变化');
      if (next === 'resolved') {
        validate(t.state === 'checking' && t.check, '请先开始验证，再确认解决', 409);
        validate(t.check.outcome === 'passed' || text, '还没有同一请求的成功记录。请填写实际验证结果。');
        t.check.outcome = 'confirmed';
        t.check.confirmation = { at, text: text || '已核对业务结果' };
      }
      if (next === 'checking') t.check = { since: at, before: t.occurrences[0]!, outcome: 'watching' };
      const label =
        next === 'checking' ? '开始验证，等待重新执行原操作。' : stageNames[t.state] + ' → ' + stageNames[next];
      remember(t, {
        at,
        type: next === 'checking' ? 'check' : 'change',
        text: label + (text ? ' · ' + text : ''),
      });
      t.state = next;
    }
    this.save(true);
    return this.detail(id);
  }
  rule(input: unknown, remove = false) {
    const rule = parseRule(input);
    validate(!rule.id.startsWith('file-'), '请在 traceway.json 中修改文件规则');
    const next = this.disk.rules.filter((r) => r.id !== rule.id);
    if (!remove) next.unshift(rule);
    validate(next.length <= 100, '最多保留 100 条本地规则');
    this.disk.rules = next;
    this.save(true);
    return this.rules;
  }
  clear() {
    const { seq, rules } = this.disk;
    this.disk = { format: 1, seq, tickets: [], rules, recent: [] };
    this.cache.clear();
    this.save(true);
  }
}
