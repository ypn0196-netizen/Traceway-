import { promises as fs } from 'node:fs';
import { createHash } from 'node:crypto';
import { SourceMap, type SourceMapPayload } from 'node:module';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import { analyze, routeScore, type Endpoint, type Unit } from './analyze';
import { InputError, object, parseRule, validate } from './input';
import type { Frame, Location, Observation, Rule, SearchHit, Snippet } from '../shared/model';
import { pathname } from '../shared/privacy';

const execute = promisify(execFile);
const ignored = new Set([
  'node_modules',
  'vendor',
  '.git',
  '.svn',
  '.hg',
  'build',
  'coverage',
  'dist',
  'target',
  'out',
  'venv',
  'release',
  '__pycache__',
  'Pods',
  'third_party',
  'tmp',
  'logs',
  'generated',
  '.traceway',
]);
const supported = /\.(?:[cm]?[jt]sx?|vue|svelte|astro|java|kt|go|py|rb|php|rs|css|scss|html|cs)$/i;
const maxSize = 768 * 1024;
const clean = (p: string) => p.replace(/\\/g, '/');
type FileUnit = {
  file: string;
  stamp: number;
  change: number;
  size: number;
  digest: string;
  unit: Unit;
  map?: SourceMap;
};
type Registered = Endpoint & { file: string };
type Hit = { file: string; line: number };
function invert(files: Map<string, FileUnit>) {
  const terms = new Map<string, Hit[]>();
  function put(key: string, file: string, line: number) {
    const values = terms.get(key) ?? [];
    // Retain ambiguity, but bound extremely common literals.
    if (values.length >= 32) return;
    values.push({ file, line });
    terms.set(key, values);
  }
  for (const { file, unit } of files.values()) {
    for (const [word, line] of unit.strings) put('text:' + word, file, line);
    for (const [key, lines] of unit.markers) for (const line of lines) put(key, file, line);
  }
  return terms;
}
const nowAndThen = () => new Promise<void>((resolve) => setImmediate(resolve));

async function gitFiles(root: string) {
  try {
    const { stdout } = await execute(
      'git',
      ['-C', root, '--no-optional-locks', 'status', '--porcelain=v1', '-z', '--untracked-files=all', '--', '.'],
      { timeout: 3500, windowsHide: true, maxBuffer: 2 * 1024 * 1024 },
    );
    const prefix = (
      await execute('git', ['-C', root, 'rev-parse', '--show-prefix'], { timeout: 2000, windowsHide: true })
    ).stdout.trim();
    const files = new Set<string>(),
      records = stdout.split('\0');
    for (let i = 0; i < records.length; i++) {
      const record = records[i]!;
      if (record.length < 4) continue;
      const file = record.slice(3);
      if (file.startsWith(prefix)) files.add(file.slice(prefix.length));
      if (/^[RC]/.test(record)) i++;
    }
    return files;
  } catch {
    return new Set<string>();
  }
}
export function within(root: string, file: string) {
  const rel = path.relative(root, file);
  return !!rel && rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel);
}
async function localFile(root: string, file: string, max: number) {
  const full = path.resolve(root, file);
  validate(within(root, full), '文件不在项目内', 404);
  const real = await fs.realpath(full);
  validate(within(root, real) && !path.relative(full, real), '文件已移动或指向其他位置', 404);
  const stat = await fs.stat(real);
  validate(stat.isFile() && stat.size <= max, '文件不可预览', 413);
  return { real, stat };
}
async function sourceMap(root: string, file: string, text: string) {
  const ref = text.slice(-1500000).match(/\/\/[#@]\s*sourceMappingURL=([^\s]+)\s*$/)?.[1];
  if (!ref) return;
  try {
    let json: string;
    if (/^data:application\/json[^,]*;base64,/.test(ref))
      json = Buffer.from(ref.slice(ref.indexOf(',') + 1), 'base64').toString('utf8');
    else {
      if (/^[a-z]+:|^[/\\]/i.test(ref)) return;
      const { real } = await localFile(root, path.join(path.dirname(file), ref), 2 * 1024 * 1024);
      json = await fs.readFile(real, 'utf8');
    }
    return decodeMap(json);
  } catch {
    return;
  }
}
function decodeMap(json: string) {
  const data = JSON.parse(json) as SourceMapPayload;
  if (!Array.isArray(data.sources) || data.sources.length > 10000 || typeof data.mappings !== 'string') return;
  return new SourceMap({ ...data, sourcesContent: [] });
}

// Resolve production chunks without indexing generated code. Only explicit, local map directories are read.
async function deployedMaps(root: string, dirs: unknown[], notices: string[]) {
  const result = new Map<string, SourceMap>();
  let bytes = 0;
  for (const dir of dirs.slice(0, 8)) {
    if (
      typeof dir !== 'string' ||
      path.isAbsolute(dir) ||
      clean(dir)
        .split('/')
        .some((s) => s.startsWith('.') || s === 'node_modules')
    ) {
      notices.push('sourceMaps 只支持项目内的相对目录。');
      continue;
    }
    const candidate = path.resolve(root, dir);
    try {
      const actual = await fs.realpath(candidate);
      validate(within(root, actual) && !path.relative(actual, candidate), '不支持链接目录');
      const entries = await fs.readdir(actual, { withFileTypes: true });
      for (const ent of entries) {
        if (result.size >= 160 || bytes >= 32 * 1024 * 1024) {
          notices.push('Source Map 已达到读取上限。');
          return result;
        }
        if (!ent.isFile() || !/\.[mc]?js\.map$/i.test(ent.name)) continue;
        const file = path.join(dir, ent.name);
        try {
          const { real, stat } = await localFile(root, file, 6 * 1024 * 1024);
          bytes += stat.size;
          const map = decodeMap(await fs.readFile(real, 'utf8'));
          if (map) result.set(clean(file.slice(0, -4)), map);
        } catch {
          if (notices.length < 12) notices.push(ent.name + ' 无法解析或超过 6 MB');
        }
      }
    } catch {
      notices.push('无法读取 Source Map 目录 ' + dir.slice(0, 100));
    }
  }
  return result;
}
function asKey(name: string) {
  let s = clean(name)
    .replace(/^(?:(?:https?|webpack(?:-internal)?|file):\/\/[^/]*)/i, '')
    .split(/[?#]/, 1)[0]!;
  try {
    s = decodeURIComponent(s);
  } catch {
    /* Keep a non-encoded project path. */
  }
  return s
    .replace(/^\/+/, '')
    .replace(/^\.\//, '')
    .replace(/^@fs\//, '')
    .replace(/^~\//, '');
}
const aliasVariants = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.vue', '.mts', '.svelte'];
export function relate(files: Map<string, FileUnit>, file: string, name: string) {
  const imp = files.get(file)?.unit.imports.get(name);
  if (!imp || (!imp.startsWith('.') && !imp.startsWith('@/'))) return file;
  const key = imp.startsWith('@/') ? 'src/' + imp.slice(2) : path.posix.join(path.posix.dirname(file), imp);
  const base = key.replace(/\.[cm]?jsx?$/, '');
  return (
    [key, ...aliasVariants.flatMap((ext) => [base + ext, base + '/index' + ext])].find((n) => files.has(n)) ??
    file
  );
}
function endpointTable(files: Map<string, FileUnit>) {
  const mountPoints = new Map<string, Set<string>>();
  for (const { file, unit } of files.values())
    for (const m of unit.mounts) {
      const key = relate(files, file, m.router) + ':' + m.router;
      const prefixes = mountPoints.get(key) ?? new Set<string>();
      prefixes.add(m.prefix);
      mountPoints.set(key, prefixes);
    }
  const endpoints: Registered[] = [];
  for (const { file, unit } of files.values())
    for (const ep of unit.endpoints) {
      const prefixes = ep.side === 'server' ? mountPoints.get(file + ':' + ep.receiver) : undefined;
      for (const prefix of prefixes ?? [''])
        endpoints.push({ ...ep, file, route: (prefix + '/' + ep.route).replace(/\/{2,}/g, '/') });
    }
  return endpoints;
}
export class ProjectIndex {
  vocabulary = new Map<string, string[]>();
  files = new Map<string, FileUnit>();
  endpoints: Registered[] = [];
  modified = new Set<string>();
  notices: string[] = [];
  fileRules: Rule[] = [];
  indexed = 0;
  private scanning?: Promise<void>;
  private names = new Map<string, string[]>();
  private terms = new Map<string, Hit[]>();
  private bundles = new Map<string, SourceMap>();
  constructor(
    readonly root: string,
    private readonly demo = false,
  ) {}
  refresh() {
    if (!this.scanning)
      this.scanning = this.scan().finally(() => {
        this.scanning = undefined;
      });
    return this.scanning;
  }
  private async scan() {
    const next = new Map<string, FileUnit>();
    const notices: string[] = [];
    const vocabulary = new Map<string, string[]>();
    const configRules: Rule[] = [];
    let mapDirs: unknown[] = [];
    const changes = this.demo ? Promise.resolve(new Set<string>()) : gitFiles(this.root);
    let total = 0,
      ignoredCount = 0,
      attempts = 0,
      limit = false;
    try {
      const { real } = await localFile(this.root, 'traceway.json', 128000);
      const settings = object(JSON.parse(await fs.readFile(real, 'utf8')));
      const rules = settings.rules ?? [];
      for (const [word, values] of Object.entries(object(settings.vocabulary)).slice(0, 150)) {
        if (word.trim().length < 2 || word.length > 50 || !Array.isArray(values)) continue;
        const tokens = values
          .filter((x): x is string => typeof x === 'string' && x.trim().length >= 2 && x.length <= 80)
          .slice(0, 8);
        if (tokens.length) vocabulary.set(word.toLowerCase(), tokens);
      }
      validate(Array.isArray(rules), 'rules 应为数组');
      if (Array.isArray(settings.sourceMaps)) mapDirs = settings.sourceMaps;
      for (const raw of rules.slice(0, 100)) {
        const rule = parseRule(raw, true);
        validate(!configRules.some((r) => r.id === rule.id), '规则 ID 重复');
        configRules.push(rule);
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
        notices.push(
          'traceway.json · ' + (error instanceof InputError ? error.message : '配置格式有误或无法读取'),
        );
    }
    const folders = [''];
    while (folders.length && !limit) {
      const base = folders.shift()!;
      const list = await fs.readdir(path.join(this.root, base), { withFileTypes: true }).catch(() => null);
      if (!list) {
        if (!base) throw new InputError('无法打开项目目录，请确认目录仍然存在', 404);
        ignoredCount++;
        continue;
      }
      for (const entry of list) {
        if (entry.isSymbolicLink() || entry.name.startsWith('.') || ignored.has(entry.name)) continue;
        const file = base ? base + '/' + entry.name : entry.name;
        if (entry.isDirectory()) {
          if (file.split('/').length < 18 && folders.length < 6000) folders.push(file);
          continue;
        }
        if (!entry.isFile() || !supported.test(file) || /(?:\.d\.ts|\.min\.[cm]?js|\.bundle\.js)$/i.test(file))
          continue;
        if (next.size >= 5000 || total > 40 * 1024 * 1024 || attempts >= 10000) {
          limit = true;
          break;
        }
        if (++attempts % 40 === 0) await nowAndThen();
        try {
          const { real, stat } = await localFile(this.root, file, maxSize);
          total += stat.size;
          const old = this.files.get(file);
          if (
            old &&
            old.stamp === stat.mtimeMs &&
            old.change === stat.ctimeMs &&
            old.size === stat.size &&
            !old.map
          ) {
            next.set(file, old);
            continue;
          }
          const text = await fs.readFile(real, 'utf8');
          if (text.includes('\0')) {
            ignoredCount++;
            continue;
          }
          const unit = analyze(file, text);
          next.set(file, {
            file,
            stamp: stat.mtimeMs,
            change: stat.ctimeMs,
            size: stat.size,
            digest: createHash('sha256').update(text).digest('base64url').slice(0, 24),
            unit,
            map: await sourceMap(this.root, file, text),
          });
        } catch {
          ignoredCount++;
        }
      }
    }
    if (limit) notices.push('已到索引容量上限。可选择更具体的源码目录。');
    if (ignoredCount) notices.push(ignoredCount + ' 个文件或目录过大、不可读或不支持，已跳过。');
    if (!next.size) notices.push('没有找到可索引的源文件。仍可收集现场并导入堆栈。');
    const names = new Map<string, string[]>();
    for (const file of next.keys()) {
      const key = path.posix.basename(file);
      if (!names.has(key)) names.set(key, []);
      names.get(key)!.push(file);
    }
    const modified = await changes;
    const bundles = await deployedMaps(this.root, mapDirs, notices);
    this.modified = new Set([...modified].filter((f) => next.has(f)));
    this.names = names;
    this.files = next;
    this.vocabulary = vocabulary;
    this.terms = invert(next);
    this.bundles = bundles;
    this.endpoints = endpointTable(next);
    this.fileRules = configRules;
    this.notices = notices;
    this.indexed = Math.max(Date.now(), this.indexed + 1);
  }
  resolve(name: string) {
    const key = asKey(name);
    if (this.files.has(key)) return key;
    const candidates = this.names.get(path.posix.basename(key)) ?? [];
    const suffixes = candidates.filter((file) => key.endsWith('/' + file) || file.endsWith('/' + key));
    if (suffixes.length === 1) return suffixes[0];
    if (candidates.length === 1 && !key.includes('/')) return candidates[0];
    return undefined;
  }
  private resolveFrame(frame: Frame) {
    const file = this.resolve(frame.file);
    const key = asKey(frame.file);
    const chunks = [...this.bundles.keys()].filter(
      (f) => f === key || f.endsWith('/' + key) || key.endsWith('/' + f),
    );
    const bundle = chunks.length === 1 ? chunks[0] : undefined;
    if (!file && !bundle) return;
    const map = (file && this.files.get(file)?.map) || (bundle ? this.bundles.get(bundle) : undefined);
    try {
      const mapped = map?.findEntry(frame.line - 1, (frame.column ?? 1) - 1);
      if (
        mapped &&
        'originalSource' in mapped &&
        typeof mapped.originalSource === 'string' &&
        Number.isFinite(mapped.originalLine)
      ) {
        const src =
          this.resolve(mapped.originalSource) ??
          this.resolve(path.posix.join(path.posix.dirname(file || bundle!), mapped.originalSource));
        if (src)
          return { file: src, line: mapped.originalLine + 1, column: mapped.originalColumn + 1, mapped: true };
      }
    } catch {
      /* A broken map must not hide a valid runtime frame. */
    }
    return file ? { file, line: frame.line, column: frame.column, mapped: false } : undefined;
  }
  locate(e: Observation) {
    const locations: Location[] = [];
    const add = (l: Location) => {
      const duplicate = locations.find((x) => x.file === l.file && x.line === l.line);
      if (!duplicate) locations.push({ ...l, changed: this.modified.has(l.file) });
    };
    const request = !!e.method;
    for (const frame of e.frames.slice(0, 8)) {
      const position = this.resolveFrame(frame);
      if (!position) continue;
      const { file, line, column, mapped } = position;
      const annot = e.kind === 'feedback';
      add({
        file,
        line,
        column,
        role: annot ? 'element' : request ? 'origin' : 'stack',
        symbol: frame.fn,
        label: annot
          ? '选中元素'
          : request
            ? '请求发起'
            : e.kind === 'build'
              ? '编译位置'
              : !locations.length
                ? '异常位置'
                : '上层调用',
        certainty: 'observed',
        basis: [
          mapped ? 'Source Map 映射' : annot ? '元素标记' : e.kind === 'build' ? '编译器诊断' : '运行堆栈',
          frame.fn,
        ]
          .filter(Boolean)
          .join(' · '),
      });
    }
    if (!request && !locations.length) {
      const test = e.element?.match(/\[data-testid=["']([^"']+)["']\]/)?.[1];
      const elementId = e.element?.split('#')[1];
      const term = e.message.replace(/^(?:Uncaught\s+)?[\w.]*Error:\s*/i, '').trim();
      const key = test ? 'data-testid:' + test : elementId ? 'id:' + elementId : 'text:' + term;
      const hits = this.terms.get(key) ?? [];
      if (hits.length > 0 && hits.length <= 4)
        for (const h of hits) {
          const isElement = test || elementId;
          add({
            ...h,
            role: isElement ? 'element' : 'candidate',
            certainty: hits.length === 1 ? 'matched' : 'possible',
            label: isElement ? '元素匹配' : '文本匹配',
            basis:
              (isElement ? '元素属性与源码一致 · ' : '报错与源码常量一致 · ') +
              (test || elementId || term).slice(0, 95),
          });
        }
    }
    if (request) {
      const url = pathname(e.url);
      const top = (side: Endpoint['side']) => {
        const matched = this.endpoints
          .filter((ep) => ep.side === side && (ep.method === e.method || ep.method === 'ALL'))
          .map((ep) => ({ ep, score: routeScore(ep.route, url) * 2 + Number(ep.method === e.method) }))
          .filter((x) => x.score > 1)
          .sort((a, b) => b.score - a.score);
        return matched.filter((x) => x.score === matched[0]?.score).map((m) => m.ep);
      };
      const clients = top('browser'),
        servers = top('server');
      if (!locations.length)
        for (const ep of clients.slice(0, 3)) {
          add({
            file: ep.file,
            line: ep.line,
            role: 'origin',
            label: clients.length > 1 ? '调用候选' : '请求调用',
            basis: '静态调用 · ' + ep.method + ' ' + ep.route,
            certainty: clients.length === 1 ? 'matched' : 'possible',
          });
        }
      const near = new Set<string>();
      for (const ep of servers.slice(0, 4)) {
        const unique = servers.length === 1;
        add({
          file: ep.file,
          line: ep.line,
          role: 'handler',
          symbol: ep.symbol,
          label: unique ? '后端路由' : '路由候选',
          basis: '静态路由 · ' + ep.method + ' ' + ep.route,
          certainty: unique ? 'matched' : 'possible',
        });
        near.add(ep.file);
        if (!unique) continue;
        const fn = ep.symbol?.split('.')[0];
        const mod = fn ? relate(this.files, ep.file, fn) : ep.file;
        near.add(mod);
        const unit = this.files.get(mod)?.unit;
        const handler = unit?.symbols.find(
          (s) => s.name === fn || (!fn && s.start <= ep.line && s.end >= ep.line),
        );
        if (handler && mod !== ep.file)
          add({
            file: mod,
            line: handler.start,
            symbol: handler.name,
            label: '处理函数',
            certainty: 'matched',
            role: 'callee',
            basis: '路由绑定 · ' + handler.name,
          });
        for (const name of handler?.calls ?? []) {
          const child = relate(this.files, mod, name);
          near.add(child);
          const callee = this.files.get(child)?.unit.symbols.find((s) => s.name === name);
          if (!callee || locations.length >= 9) continue;
          add({
            file: child,
            line: callee.start,
            symbol: name,
            label: '下游调用',
            certainty: 'possible',
            role: 'callee',
            basis: handler!.name + ' → ' + name + ' · 静态调用',
          });
        }
      }
      const terms = [
        ...new Set([
          e.message,
          ...e.message.split(/\s+·\s+|\n|:\s+/),
          ...(e.message.match(/\b[A-Z][A-Z0-9]+(?:_[A-Z0-9]+)+\b/g) ?? []),
        ]),
      ]
        .filter((t) => t.length >= 6 && !/^HTTP \d+$/.test(t))
        .sort((a, b) => b.length - a.length)
        .slice(0, 8);
      const perFile = new Map<string, Hit & { term: string }>();
      for (const term of terms)
        for (const hit of this.terms.get('text:' + term) ?? []) {
          if (!perFile.has(hit.file)) perFile.set(hit.file, { ...hit, term });
        }
      const matches = [...perFile.values()];
      const connected = matches.filter((m) => near.has(m.file));
      const ranked = connected.length ? connected : matches;
      if (ranked.length > 0 && ranked.length <= 3)
        for (const m of ranked) {
          const strong = ranked.length === 1;
          const old = locations.findIndex((l) => l.file === m.file && l.role === 'callee');
          if (old !== -1) locations.splice(old, 1);
          add({
            file: m.file,
            line: m.line,
            role: 'literal',
            label: strong ? '错误分支' : '文本候选',
            basis: '响应与源码常量一致 · ' + m.term.slice(0, 90),
            certainty: strong ? 'matched' : 'possible',
          });
        }
    }
    const literal = locations.findIndex((l) => l.role === 'literal' && l.certainty === 'matched');
    const entry = locations.findIndex((l) => l.role === 'handler' && l.certainty === 'matched');
    const startAt = literal >= 0 ? literal : entry >= 0 && (e.status ?? 0) >= 500 ? entry : 0;
    return { locations, startAt };
  }
  search(query: string): SearchHit[] {
    const value = clean(query.trim().slice(0, 180));
    if (!value) return [];
    const byLine = value.match(/^(.+?):(\d+)(?::\d+)?$/);
    const name = byLine?.[1] || value;
    const needle = name.toLowerCase();
    const exact = this.resolve(name);
    const http = /^(?:(GET|POST|PUT|PATCH|DELETE|OPTIONS|HEAD|ALL)\s+)?(\/\S+)$/i.exec(value);
    const hits = new Map<string, SearchHit & { score: number }>();
    const push = (file: string, line: number, label: string, via: SearchHit['via'], score: number) => {
      const key = file + ':' + line;
      const current = hits.get(key);
      if (line > 0 && Number.isSafeInteger(line) && (!current || score > current.score))
        hits.set(key, { file, line, label: label.slice(0, 140), via, score });
    };
    if (exact) push(exact, Number(byLine?.[2] || 1), exact, '文件', 140);
    for (const ep of this.endpoints) {
      const label = ep.method + ' ' + ep.route;
      const method = http?.[1]?.toUpperCase();
      if (http && (!method || ep.method === 'ALL' || ep.method === method) && routeScore(ep.route, http[2]!))
        push(ep.file, ep.line, label, ep.side === 'server' ? '路由' : '调用', ep.side === 'server' ? 119 : 117);
      else if (label.toLowerCase().includes(needle))
        push(ep.file, ep.line, label, ep.side === 'server' ? '路由' : '调用', 77);
    }
    for (const [file, row] of this.files) {
      const fileKey = file.toLowerCase();
      if (fileKey.includes(needle))
        push(file, Number(byLine?.[2] || 1), file, '文件', fileKey.endsWith(needle) ? 110 : 62);
      if (byLine) continue;
      for (const symbol of row.unit.symbols) {
        const lower = symbol.name.toLowerCase();
        if (lower.includes(needle))
          push(
            file,
            symbol.start,
            symbol.name,
            '符号',
            lower === needle ? 115 : lower.startsWith(needle) ? 82 : 58,
          );
      }
    }
    if (needle.length >= 3 && !byLine) {
      let found = 0;
      for (const [token, refs] of this.terms) {
        const word = token.slice(token.indexOf(':') + 1);
        if (!word.toLowerCase().includes(needle)) continue;
        for (const hit of refs) {
          push(
            hit.file,
            hit.line,
            word,
            token.startsWith('text:') ? '文本' : '标记',
            word.toLowerCase() === needle ? 111 : 45,
          );
          found++;
        }
        if (found > 650) break;
      }
    }
    return [...hits.values()]
      .sort(
        (a, b) =>
          b.score - a.score || a.file.length - b.file.length || a.file.localeCompare(b.file) || a.line - b.line,
      )
      .slice(0, 40)
      .map(({ score: _score, ...hit }) => hit);
  }
  async snippet(file: string, line: number, radius: number): Promise<Snippet> {
    const f = this.files.get(file);
    validate(f && Number.isSafeInteger(line) && line > 0, '没有找到索引中的文件或行号', 404);
    const { real, stat } = await localFile(this.root, file, maxSize).catch(() => {
      throw new InputError('文件已变动，请重新索引', 404);
    });
    const source = (await fs.readFile(real, 'utf8')).split(/\r?\n/);
    const at = Math.min(source.length, line);
    const first = Math.max(1, Math.min(at - radius, source.length - radius * 2));
    const editorPath = clean(real)
      .split('/')
      .map((p) => (/^[A-Z]:$/i.test(p) ? p : encodeURIComponent(p)))
      .join('/');
    return {
      file,
      at: line,
      total: source.length,
      first,
      shifted: line > source.length || stat.mtimeMs !== f.stamp,
      lines: source
        .slice(first - 1, first + radius * 2)
        .map((s) => (s.length > 800 ? s.slice(0, 800) + '…' : s)),
      editor: 'vscode://file/' + editorPath.replace(/^\/+/, '') + ':' + line,
    };
  }
}
