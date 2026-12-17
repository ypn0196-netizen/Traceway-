import { scrub } from './privacy';

export const toolNames = {
  json: 'JSON 格式化',
  structure: 'JSON 差异',
  diff: '文本对比',
  url: 'URL 解析',
  encoding: 'URL 编解码',
  base64: 'Base64',
  time: '时间戳',
  csv: 'CSV 与 JSON',
  uuid: 'UUID',
  color: '颜色转换',
  redact: '日志脱敏',
  digest: 'SHA-256',
} as const;
export type Utility = keyof typeof toolNames;
export interface Output {
  text: string;
  lines?: { type: 'same' | 'add' | 'remove'; value: string }[];
  summary?: string;
}
type Patch = NonNullable<Output['lines']>;
const json = (s: string) => {
  try {
    return JSON.parse(s);
  } catch (e) {
    throw Error('JSON 无法解析 · ' + (e as Error).message);
  }
};
export function structuredDiff(left: unknown, right: unknown) {
  const changes: string[] = [];
  function walk(a: unknown, b: unknown, p: string, depth: number) {
    if (depth > 72) throw Error('JSON 嵌套超过 72 层，请缩小范围。');
    if (changes.length > 1800) throw Error('差异超过 1800 处，请选择具体字段。');
    if (Object.is(a, b)) return;
    if (a && b && typeof a === 'object' && typeof b === 'object' && Array.isArray(a) === Array.isArray(b)) {
      for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
        const id =
          p +
          (Array.isArray(a)
            ? '[' + k + ']'
            : /^[A-Za-z_$][\w$]*$/.test(k)
              ? '.' + k
              : '[' + JSON.stringify(k) + ']');
        const x = (a as Record<string, unknown>)[k],
          y = (b as Record<string, unknown>)[k];
        if (!Object.hasOwn(a, k)) changes.push('+ ' + id + ' = ' + JSON.stringify(y));
        else if (!Object.hasOwn(b, k)) changes.push('− ' + id + ' = ' + JSON.stringify(x));
        else walk(x, y, id, depth + 1);
      }
    } else changes.push('~ ' + p + '   ' + JSON.stringify(a) + ' → ' + JSON.stringify(b));
  }
  walk(left, right, '$', 0);
  return changes;
}
export function lineDiff(left: string, right: string): Output {
  const a = left.replace(/\r\n?/g, '\n').split('\n'),
    b = right.replace(/\r\n?/g, '\n').split('\n');
  if (a.length * b.length > 3e6 || a.length > 5000 || b.length > 5000)
    throw Error('对比内容过长，请分段处理。');
  const matrix = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      matrix[i]![j] =
        a[i] === b[j] ? matrix[i + 1]![j + 1]! + 1 : Math.max(matrix[i + 1]![j]!, matrix[i]![j + 1]!);
  const lines: Patch = [];
  let i = 0,
    j = 0,
    adds = 0,
    deletes = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      lines.push({ type: 'same', value: a[i++]! });
      j++;
    } else if (j === b.length || (i < a.length && matrix[i + 1]![j]! >= matrix[i]![j + 1]!)) {
      lines.push({ type: 'remove', value: a[i++]! });
      deletes++;
    } else {
      lines.push({ type: 'add', value: b[j++]! });
      adds++;
    }
  }
  return {
    lines,
    summary: '新增 ' + adds + ' 行 · 删除 ' + deletes + ' 行',
    text: lines.map((l) => (l.type === 'add' ? '+ ' : l.type === 'remove' ? '- ' : '  ') + l.value).join('\n'),
  };
}
export function csvRows(text: string) {
  const input = text
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .replace(/\n$/, '');
  const rows: string[][] = [];
  let row: string[] = [],
    value = '',
    quoted = false;
  for (let i = 0; i < input.length; i++) {
    const c = input[i]!;
    if (c === '"') {
      if (quoted && input[i + 1] === '"') {
        value += '"';
        i++;
      } else if (quoted || value === '') quoted = !quoted;
      else throw Error('CSV 中的引号位置有误');
    } else if (!quoted && (c === ',' || c === '\n')) {
      row.push(value);
      value = '';
      if (c === '\n') {
        rows.push(row);
        row = [];
      }
    } else value += c;
  }
  if (quoted) throw Error('CSV 有未闭合的引号');
  row.push(value);
  rows.push(row);
  return rows;
}
function csvText(raw: string, reverse: boolean) {
  if (!reverse) {
    const [header, ...rows] = csvRows(raw);
    if (!header || new Set(header).size !== header.length || header.some((h) => !h.trim()))
      throw Error('第一行需要不重复且非空的列名');
    return JSON.stringify(
      rows.map((r, i) => {
        if (r.length !== header.length) throw Error('第 ' + (i + 2) + ' 行的列数与标题不一致');
        return Object.fromEntries(header.map((k, j) => [k, r[j]]));
      }),
      null,
      2,
    );
  }
  const rows = json(raw);
  if (!Array.isArray(rows) || !rows.length || rows.some((v) => !v || typeof v !== 'object' || Array.isArray(v)))
    throw Error('需要非空 JSON 对象数组。');
  const keys = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  const quote = (v: unknown) => {
    const s = typeof v === 'object' && v !== null ? JSON.stringify(v) : String(v ?? '');
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  return [
    keys.map(quote).join(','),
    ...rows.map((r) => keys.map((k) => quote(Object.hasOwn(r, k) ? r[k] : '')).join(',')),
  ].join('\n');
}
function color(input: string) {
  let v = input.replace(/^#/, '');
  if (/^[\da-f]{3}$/i.test(v))
    v = v
      .split('')
      .map((c) => c + c)
      .join('');
  const rgb = v.match(/^rgb\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)$/i);
  if (rgb)
    v = rgb
      .slice(1)
      .map((s) => {
        if (Number(s) > 255) throw Error('颜色通道范围为 0 至 255');
        return Number(s).toString(16).padStart(2, '0');
      })
      .join('');
  if (!/^[\da-f]{6}$/i.test(v)) throw Error('输入 #RGB、#RRGGBB 或 rgb(r,g,b)');
  const values = [0, 2, 4].map((n) => parseInt(v.slice(n, n + 2), 16));
  const [r, g, b] = values.map((n) => n / 255) as [number, number, number];
  const lo = Math.min(r, g, b),
    hi = Math.max(r, g, b),
    delta = hi - lo,
    l = (lo + hi) / 2;
  const s = delta === 0 ? 0 : delta / (1 - Math.abs(2 * l - 1));
  const h =
    delta === 0
      ? 0
      : ((hi === r ? (g - b) / delta : hi === g ? (b - r) / delta + 2 : (r - g) / delta + 4) * 60 + 360) % 360;
  return (
    '#' +
    v.toUpperCase() +
    '\nrgb(' +
    values.join(', ') +
    ')\nhsl(' +
    (Math.round(h) % 360) +
    ', ' +
    Math.round(s * 100) +
    '%, ' +
    Math.round(l * 100) +
    '%)'
  );
}
function times(input: string) {
  const dt = /^-?\d{1,13}$/.test(input)
    ? new Date(Number(input) * (input.replace('-', '').length <= 10 ? 1000 : 1))
    : new Date(input);
  if (!Number.isFinite(dt.getTime())) throw Error('请输入有效的时间戳或日期时间');
  return [
    '本地时间  ' +
      dt.toLocaleString('zh-CN', { hour12: false }) +
      ' · ' +
      Intl.DateTimeFormat().resolvedOptions().timeZone,
    'UTC       ' + dt.toISOString(),
    '秒        ' + Math.floor(dt.getTime() / 1000),
    '毫秒      ' + dt.getTime(),
  ].join('\n');
}
export async function utility(tool: Utility, raw: string, right = '', reverse = false): Promise<Output> {
  if (raw.length > 140000 || right.length > 140000) throw Error('每段输入最多 140000 个字符');
  const input = raw.trim();
  if (tool !== 'uuid' && tool !== 'diff' && !input) return { text: '' };
  switch (tool) {
    case 'json':
      return { text: JSON.stringify(json(input), null, reverse ? 0 : 2) };
    case 'structure': {
      const items = structuredDiff(json(input), json(right));
      return { text: items.join('\n') || '两个 JSON 内容一致', summary: items.length + ' 处字段差异' };
    }
    case 'diff':
      return lineDiff(raw, right);
    case 'url': {
      let url: URL;
      try {
        url = new URL(input);
      } catch {
        throw Error('请输入带协议的完整 URL');
      }
      return {
        text: JSON.stringify(
          {
            协议: url.protocol,
            域名: url.hostname,
            端口: url.port || '默认',
            路径: url.pathname,
            查询参数: [...url.searchParams].map(([键, 值]) => ({ 键, 值 })),
            片段: url.hash,
          },
          null,
          2,
        ),
      };
    }
    case 'encoding':
      try {
        return { text: reverse ? decodeURIComponent(raw) : encodeURIComponent(raw) };
      } catch {
        throw Error('无效的 URL 编码。');
      }
    case 'base64': {
      if (reverse)
        try {
          return {
            text: new TextDecoder('utf-8', { fatal: true }).decode(
              Uint8Array.from(atob(input), (c) => c.charCodeAt(0)),
            ),
          };
        } catch {
          throw Error('无法解码为 UTF-8 文本。');
        }
      const bytes = new TextEncoder().encode(raw);
      let chunk = '';
      for (let i = 0; i < bytes.length; i += 8192) chunk += String.fromCharCode(...bytes.subarray(i, i + 8192));
      return { text: btoa(chunk) };
    }
    case 'time':
      return { text: times(input) };
    case 'uuid': {
      const n = Number(input || 1);
      if (!Number.isInteger(n) || n < 1 || n > 100) throw Error('请填写 1 至 100 之间的数量。');
      return { text: Array.from({ length: n }, () => crypto.randomUUID()).join('\n') };
    }
    case 'csv':
      return { text: csvText(raw, reverse) };
    case 'color':
      return { text: color(input) };
    case 'redact':
      return {
        text: raw
          .split(/\r?\n/)
          .map((line) => scrub(line, 16000))
          .join('\n'),
      };
    case 'digest':
      return {
        text: [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw)))]
          .map((n) => n.toString(16).padStart(2, '0'))
          .join(''),
      };
  }
}
