import ts from 'typescript';

export interface Endpoint {
  method: string;
  route: string;
  line: number;
  symbol?: string;
  receiver?: string;
  side: 'server' | 'browser';
}
interface Mount {
  prefix: string;
  router: string;
}
export interface Unit {
  imports: Map<string, string>;
  mounts: Mount[];
  endpoints: Endpoint[];
  symbols: Array<{ name: string; start: number; end: number; calls: string[] }>;
  strings: Map<string, number>;
  markers: Map<string, number[]>;
}
const methods = new Set(['get', 'post', 'patch', 'put', 'head', 'delete', 'all', 'options']);
const pathLike = (s: string) => s.startsWith('/') || /^https?:\/\//.test(s);
function staticText(node?: ts.Node): string {
  if (!node) return '';
  if (ts.isStringLiteralLike(node)) return node.text;
  if (ts.isTemplateExpression(node))
    return node.head.text + node.templateSpans.map((p) => ':value' + p.literal.text).join('');
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken)
    return (staticText(node.left) || ':value') + (staticText(node.right) || ':value');
  return '';
}
function routeOf(raw: string) {
  return (raw.replace(/^https?:\/\/[^/]+/i, '').split(/[?#]/, 1)[0] || '/').replace(
    /\{[^}]+\}|<[^>]+>|\[[^\]]+\]/g,
    ':value',
  );
}
export function routeScore(template: string, path: string): number {
  const a = routeOf(template).split('/').filter(Boolean);
  const b = path.split('/').filter(Boolean);
  const star = a.at(-1) === '*';
  if (star) a.pop();
  if (star ? a.length > b.length : a.length !== b.length) return 0;
  let exact = 0;
  for (let i = 0; i < a.length; i++) {
    if (a[i] === b[i]) exact++;
    else if (!a[i]!.startsWith(':')) return 0;
  }
  return exact * 100 + a.length * 2 + (star ? 1 : 2);
}
export function analyze(file: string, text: string): Unit {
  const result: Unit = {
    imports: new Map(),
    mounts: [],
    endpoints: [],
    symbols: [],
    strings: new Map(),
    markers: new Map(),
  };
  // Framework metadata is often stripped from production. Prefer explicit IDs over guessing from visible text.
  if (/\.(?:[jt]sx|vue|svelte|html|astro|php)$/i.test(file)) {
    for (const [i, line] of text.split('\n').entries()) {
      for (const m of line.matchAll(/(?:^|[\s<])(id|data-testid)\s*=\s*["']([\w.:/-]{1,100})["']/g)) {
        const key = m[1] + ':' + m[2];
        const lines = result.markers.get(key) ?? [];
        if (lines.length < 5 && result.markers.size < 1600) {
          lines.push(i + 1);
          result.markers.set(key, lines);
        }
      }
    }
  }
  if (!/\.[cm]?[jt]sx?$|\.(?:vue|svelte)$/i.test(file)) {
    parseOther(file, text, result);
    return result;
  }
  if (/\.(vue|svelte)$/i.test(file)) {
    // Preserve original line offsets while removing the surrounding template.
    const parts = [...text.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)];
    const original = text;
    const extracted = Array(original.split('\n').length).fill('');
    for (const part of parts) {
      const start = original.slice(0, part.index! + part[0].indexOf('>') + 1).split('\n').length - 1;
      part[1]!.split('\n').forEach((line, n) => (extracted[start + n] = line));
    }
    text = extracted.join('\n');
  }
  const source = ts.createSourceFile(
    file,
    text,
    ts.ScriptTarget.Latest,
    false,
    /\.[jt]sx$/i.test(file) ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const loc = (pos: number) => source.getLineAndCharacterOfPosition(pos).line + 1;
  const line = (n: ts.Node) => loc(n.getStart(source));
  const code = (n?: ts.Node) => n?.getText(source).slice(0, 180) || '';
  function remember(n: ts.Node, name: string) {
    if (!name || result.symbols.length > 800) return;
    const calls = new Set<string>();
    const walk = (child: ts.Node) => {
      if (ts.isCallExpression(child)) calls.add(code(child.expression).split('.')[0]!);
      if (calls.size < 48) ts.forEachChild(child, walk);
    };
    ts.forEachChild(n, walk);
    result.symbols.push({ name, start: line(n), end: loc(n.end), calls: [...calls] });
    if (/\/api\//i.test('/' + file) && /\/route\.[jt]sx?$/.test(file) && methods.has(name.toLowerCase())) {
      result.endpoints.push({
        line: line(n),
        method: name.toUpperCase(),
        side: 'server',
        symbol: name,
        route: routeOf('/' + file.slice(file.indexOf('api/')).replace(/\/route\.[jt]sx?$/, '')),
      });
    }
  }
  function visit(n: ts.Node) {
    if (ts.isImportDeclaration(n)) {
      const target = staticText(n.moduleSpecifier);
      const clause = n.importClause;
      if (target && clause) {
        if (clause.name) result.imports.set(clause.name.text, target);
        const bindings = clause.namedBindings;
        if (bindings && ts.isNamedImports(bindings))
          for (const item of bindings.elements) result.imports.set(item.name.text, target);
        if (bindings && ts.isNamespaceImport(bindings)) result.imports.set(bindings.name.text, target);
      }
    }
    if (ts.isFunctionDeclaration(n) || ts.isMethodDeclaration(n)) remember(n, code(n.name));
    if (ts.isVariableDeclaration(n) && n.initializer) {
      if (ts.isArrowFunction(n.initializer) || ts.isFunctionExpression(n.initializer))
        remember(n, code(n.name));
      if (ts.isCallExpression(n.initializer) && code(n.initializer.expression) === 'require') {
        const target = staticText(n.initializer.arguments[0]);
        if (target) result.imports.set(code(n.name), target);
      }
    }
    if (ts.isStringLiteralLike(n) && n.text.length >= 6 && n.text.length <= 240 && result.strings.size < 1200) {
      if (!result.strings.has(n.text)) result.strings.set(n.text, line(n));
    }
    if (ts.isCallExpression(n)) {
      const left = n.expression,
        args = n.arguments,
        raw = staticText(args[0]);
      const receiver = ts.isPropertyAccessExpression(left) ? code(left.expression) : '';
      const fn = (ts.isPropertyAccessExpression(left) ? left.name.text : code(left)).toLowerCase();
      if (fn === 'use' && raw.startsWith('/') && args[1])
        result.mounts.push({ prefix: raw, router: code(args[1]) });
      if (pathLike(raw) && (fn === 'fetch' || methods.has(fn))) {
        const opts = args[1];
        const methodName =
          opts && ts.isObjectLiteralExpression(opts)
            ? opts.properties.find((p) => p.name && code(p.name).replace(/['"]/g, '') === 'method')
            : undefined;
        const method =
          fn === 'fetch'
            ? methodName && ts.isPropertyAssignment(methodName)
              ? staticText(methodName.initializer).toUpperCase() || 'ALL'
              : 'GET'
            : fn.toUpperCase();
        const server =
          fn !== 'fetch' &&
          !!receiver &&
          /app|route|fastify|server|express|^api$|^r$/i.test(receiver) &&
          !/axios|client|http/i.test(receiver) &&
          !!opts;
        const handler = args.at(-1);
        result.endpoints.push({
          method,
          route: routeOf(raw),
          line: line(n),
          side: server ? 'server' : 'browser',
          receiver,
          symbol:
            server && handler && (ts.isIdentifier(handler) || ts.isPropertyAccessExpression(handler))
              ? code(handler)
              : undefined,
        });
      }
    }
    ts.forEachChild(n, visit);
  }
  visit(source);
  return result;
}

function parseOther(file: string, text: string, unit: Unit) {
  let prefix = '';
  const lines = text.split(/\r?\n/);
  for (const [i, raw] of lines.entries()) {
    const s = raw.trim().slice(0, 2000);
    let method: string | undefined, route: string | undefined;
    if (file.endsWith('.py')) {
      const m = s.match(/^@[\w.]+\.(get|post|put|delete|patch|route)\s*\(\s*['"]([^'"]+)/i);
      if (m) {
        method = m[1] === 'route' ? s.match(/methods\s*=\s*\[\s*['"](\w+)/)?.[1] || 'GET' : m[1];
        route = m[2];
      }
    } else if (file.endsWith('.go')) {
      const m = s.match(/\.(GET|POST|PUT|PATCH|DELETE|Get|Post|Put|Patch|Delete)\s*\(\s*"([^"]+)/);
      if (m) {
        method = m[1];
        route = m[2];
      }
    } else if (/\.(?:java|kt)$/.test(file)) {
      const root = s.match(/^@RequestMapping\(\s*(?:value\s*=\s*)?"([^"]+)"/);
      if (root) prefix = root[1]!;
      const m = s.match(/^@(Get|Post|Delete|Put|Patch)Mapping(?:\(\s*(?:(?:path|value)\s*=\s*)?"([^"]*)")?/);
      if (m) {
        method = m[1];
        route = (prefix + '/' + (m[2] ?? '')).replace(/\/+/g, '/');
      }
    }
    if (method && route)
      unit.endpoints.push({ side: 'server', route: routeOf(route), method: method.toUpperCase(), line: i + 1 });
    for (const match of s.matchAll(/['"]([^'"\r\n]{6,200})['"]/g)) {
      if (unit.strings.size < 1200 && !unit.strings.has(match[1]!)) unit.strings.set(match[1]!, i + 1);
    }
  }
}
