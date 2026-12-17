import { type Blueprint, type CodePoint, type Layer, type Link, projectArea } from '../shared/work';
import type { CaseBook } from './cases';
import { relate, type ProjectIndex } from './indexer';
import { routeScore } from './analyze';

function layer(file: string, browser: boolean, server: boolean): Layer {
  const p = '/' + file.toLowerCase();
  if (/\/(?:tests?|__tests__|spec|e2e)\/|\.(?:test|spec)\./.test(p)) return 'test';
  if (/\/(?:models?|db|schema|repositories|entities|migrations|data)\/|\.(?:model|entity|repository)\./.test(p))
    return 'data';
  if (server || /\/(?:server|backend|services?|handlers?|routes?|controllers?|internal)\//.test(p))
    return 'service';
  if (
    browser ||
    /\.(?:[jt]sx|vue|svelte|css|scss|html|astro)$|\/(?:pages|web|client|frontend|views|components)\//.test(p)
  )
    return 'ui';
  return 'common';
}
const cache = new WeakMap<ProjectIndex, { rev: number; data: Blueprint }>();
function compute(index: ProjectIndex): Blueprint {
  const points = new Map<string, CodePoint>(),
    edges = new Map<string, Link>();
  const fileId = (file: string) => 'f:' + file;
  let partial = false;
  function edge(from: string, to: string, kind: Link['kind'], label: string, line?: number) {
    if (from === to || !points.has(from) || !points.has(to)) return;
    if (edges.size >= 20000) {
      partial = true;
      return;
    }
    const key = [from, to, kind].join('\n');
    if (!edges.has(key)) edges.set(key, { from, to, kind, label: label.slice(0, 130), line });
  }
  for (const { file, unit } of index.files.values()) {
    const id = fileId(file);
    const group = layer(
      file,
      unit.endpoints.some((e) => e.side === 'browser'),
      unit.endpoints.some((e) => e.side === 'server'),
    );
    points.set(id, {
      id,
      layer: group,
      label: file.split('/').pop()!,
      file,
      module: file.includes('/') ? file.split('/').slice(0, -1).join('/') : '项目根目录',
      changed: index.modified.has(file),
      symbols: unit.symbols.slice(0, 12).map((s) => s.name),
      tickets: [],
    });
  }
  for (const { file, unit } of index.files.values()) {
    const used = new Set(unit.symbols.flatMap((s) => s.calls));
    for (const [name] of unit.imports) {
      const dest = relate(index.files, file, name);
      if (dest === file) continue;
      const invoked = used.has(name);
      const from = fileId(file),
        to = fileId(dest);
      if (invoked) edges.delete([from, to, 'import'].join('\n'));
      if (!invoked && edges.has([from, to, 'call'].join('\n'))) continue;
      edge(from, to, invoked ? 'call' : 'import', name);
    }
  }
  const servers = index.endpoints.filter((e) => e.side === 'server');
  const api = (method: string, path: string) => {
    const stable = path.replace(/:[\w$-]+/g, ':id');
    const label = method + ' ' + stable,
      id = 'api:' + label;
    if (!points.has(id))
      points.set(id, {
        id,
        label,
        layer: 'api',
        module: stable.split('/').filter(Boolean).slice(0, 2).join('/') || '/',
        symbols: [],
        tickets: [],
        changed: false,
      });
    return id;
  };
  for (const ep of servers) {
    const mid = api(ep.method, ep.route);
    edge(mid, fileId(ep.file), 'handle', ep.symbol || '注册路由', ep.line);
    if (ep.symbol) {
      const id = ep.symbol.split('.')[0]!;
      const dest = relate(index.files, ep.file, id);
      if (dest !== ep.file) edge(fileId(ep.file), fileId(dest), 'call', id);
    }
  }
  for (const ep of index.endpoints.filter((e) => e.side === 'browser')) {
    let best = 0;
    const found: typeof servers = [];
    for (const h of servers) {
      if (h.method !== ep.method && h.method !== 'ALL' && ep.method !== 'ALL') continue;
      const score = routeScore(h.route, ep.route);
      if (!score || score < best) continue;
      if (score > best) {
        found.length = 0;
        best = score;
      }
      found.push(h);
    }
    for (const target of found.length ? found : [ep])
      edge(fileId(ep.file), api(target.method, target.route), 'request', ep.method + ' ' + ep.route, ep.line);
  }
  return { points: [...points.values()], links: [...edges.values()], partial };
}

export function blueprint(book: CaseBook, includeIssues = true): Blueprint {
  let stored = cache.get(book.index);
  if (!stored || stored.rev !== book.index.indexed) {
    stored = { rev: book.index.indexed, data: compute(book.index) };
    cache.set(book.index, stored);
  }
  const data = stored.data;
  if (!includeIssues) return data;
  const byFile = new Map<string, string[]>();
  for (const item of book.list()) {
    if (!item.file || ['resolved', 'muted'].includes(item.state)) continue;
    const f = item.file.replace(/:\d+$/, '');
    const ids = byFile.get(f) || [];
    ids.push(item.id);
    byFile.set(f, ids);
  }
  return {
    ...data,
    points: data.points.map((p) => (p.file && byFile.has(p.file) ? { ...p, tickets: byFile.get(p.file)! } : p)),
  };
}
export function describeGraph(graph: Blueprint, keys: string[], radius = 2, cap = 22) {
  const area = projectArea(graph, keys, radius, cap);
  const names = new Map(area.points.map((p) => [p.id, p.file || p.label]));
  const messages: string[] = [];
  for (const link of area.links) {
    if (!names.has(link.from) || !names.has(link.to)) continue;
    const action = { import: '引用', call: '调用', request: '请求', handle: '处理' }[link.kind];
    messages.push(
      names.get(link.from) +
        ' → ' +
        names.get(link.to) +
        '（' +
        action +
        ' ' +
        link.label +
        (link.line ? '，第 ' + link.line + ' 行' : '') +
        '）',
    );
  }
  return { ...area, relations: messages.slice(0, cap) };
}
