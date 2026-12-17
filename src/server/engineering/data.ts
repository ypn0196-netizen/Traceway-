import path from 'node:path';
import fs from 'node:fs/promises';
import { createHmac, randomBytes } from 'node:crypto';
import { setImmediate as tick } from 'node:timers/promises';
import { parse as parseCSV } from 'csv-parse/sync';
import { validate, object, InputError } from '../input';
import { hash, num, readLocal, safeText } from './local';
import type { JobContext } from './types';

type Cell = string | number | boolean;
interface Column {
  name: string;
  type: string;
  parent?: string;
  parentKey?: string;
  unique?: boolean;
  primary?: boolean;
  uuid?: boolean;
}
interface Table {
  name: string;
  fields: Column[];
}
const identifier = /^[A-Za-z_][A-Za-z0-9_]{0,60}$/;
const numericTypes =
  /^(?:tinyint|int(?:eger|[248])?|bigint|smallint|serial|bigserial|decimal|double|float|numeric|real|number|money)$/i;
const dataTypes =
  /^(?:text|uuid|bool|boolean|string|n?varchar2?|n?char|date|datetime2?|timestamp|timestamptz|bytes|jsonb?|longtext|mediumtext|enum|citext|time)$/i;
const sample: Table[] = [
  {
    name: 'customers',
    fields: [
      { name: 'id', type: 'int', primary: true },
      { name: 'name', type: 'string' },
      { name: 'email', type: 'string' },
      { name: 'created_at', type: 'datetime' },
    ],
  },
  {
    name: 'orders',
    fields: [
      { name: 'id', type: 'int', primary: true },
      { name: 'customer_id', type: 'int', parent: 'customers', parentKey: 'id' },
      { name: 'amount_cents', type: 'int' },
      { name: 'status', type: 'text' },
      { name: 'created_at', type: 'datetime' },
    ],
  },
];

// Split at top-level separators only. Nested CHECK and DECIMAL parentheses and
// commas inside SQL string constants must not turn into new columns.
function splitColumns(body: string) {
  const result: string[] = [];
  let start = 0,
    depth = 0,
    quoted = false;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (ch === "'") {
      if (quoted && body[i + 1] === "'") {
        i++;
        continue;
      }
      quoted = !quoted;
      continue;
    }
    if (quoted) continue;
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === ',' && depth === 0) {
      result.push(body.slice(start, i).trim());
      start = i + 1;
    }
  }
  result.push(body.slice(start).trim());
  validate(depth === 0 && !quoted, '表定义的括号或引号没有闭合。');
  return result.filter(Boolean);
}
function sqlTables(source: string): Table[] {
  const text = source
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/--[^\n]*/g, '')
    .replace(/[`"\[\]]/g, '');
  const pattern = /\bcreate\s+table\s+(?:if\s+not\s+exists\s+)?(?:\w+\.)?(\w+)\s*\(/gi;
  const tables: Table[] = [];
  for (let m = pattern.exec(text); m; m = pattern.exec(text)) {
    const start = pattern.lastIndex;
    let level = 1,
      i = start,
      quoted = false;
    for (; i < text.length; i++) {
      if (text[i] === "'") {
        if (quoted && text[i + 1] === "'") {
          i++;
          continue;
        }
        quoted = !quoted;
        continue;
      }
      if (quoted) continue;
      if (text[i] === '(') level++;
      if (text[i] === ')' && --level === 0) break;
    }
    validate(level === 0, '建表语句未闭合，请检查括号。');
    pattern.lastIndex = i + 1;
    const fields: Column[] = [],
      links = new Map<string, Pick<Column, 'parent' | 'parentKey'>>(),
      unique = new Set<string>();
    let primary = '';
    for (const raw of splitColumns(text.slice(start, i))) {
      const row = raw.replace(/^constraint\s+\w+\s+/i, '').trim();
      const fk =
        /^foreign\s+key(?:\s+\w+)?\s*\(\s*(\w+)\s*\)\s*references\s+(?:\w+\.)?(\w+)\s*(?:\(\s*(\w+)\s*\))?/i.exec(
          row,
        );
      if (/^foreign\s+key/i.test(row)) {
        validate(
          fk && !/references\s+(?:\w+\.)?\w+\s*\([^)]*,/i.test(row),
          '目前支持单列外键，请拆分复合关联或改用简化的样例表。',
        );
        links.set(fk[1]!.toLowerCase(), { parent: fk[2], parentKey: fk[3] });
        continue;
      }
      if (/^primary\s+key/i.test(row)) {
        const key = /^primary\s+key\s*\(\s*(\w+)\s*\)/i.exec(row);
        validate(key, '目前仅支持单列主键。');
        primary = key[1]!.toLowerCase();
        continue;
      }
      const un = /^unique(?:\s+(?:key|index))?(?:\s+\w+)?\s*\(\s*(\w+)\s*\)/i.exec(row);
      if (un) {
        unique.add(un[1]!.toLowerCase());
        continue;
      }
      if (/^(?:index|key|check|unique|fulltext|exclude)\b/i.test(row)) continue;
      const col = /^(\w+)\s+(\w+)/.exec(row);
      validate(
        col && (dataTypes.test(col[2]!) || numericTypes.test(col[2]!)),
        '发现不支持的列类型或列名。当前支持常见数值、文本、布尔、日期、UUID 与 JSON。',
      );
      const ref = /\breferences\s+(?:\w+\.)?(\w+)\s*(?:\(\s*(\w+)\s*\))?/i.exec(row);
      validate(!/references\s+(?:\w+\.)?\w+\s*\([^)]*,/i.test(row), '暂不支持复合外键。');
      fields.push({
        name: col[1]!,
        type: col[2]!,
        parent: ref?.[1],
        parentKey: ref?.[2],
        primary: /\bprimary\s+key\b/i.test(row),
        unique: /\bunique\b/i.test(row),
        uuid: /\buuid\b/i.test(row),
      });
    }
    for (const field of fields) {
      const k = field.name.toLowerCase();
      if (primary === k) field.primary = true;
      if (unique.has(k)) field.unique = true;
      if (links.has(k)) {
        Object.assign(field, links.get(k));
        links.delete(k);
      }
    }
    validate(!links.size && (!primary || fields.some((x) => x.primary)), '主键或外键引用了未声明的字段。');
    tables.push({ name: m[1]!, fields });
  }
  return tables;
}
function prismaTables(text: string): Table[] {
  const tables: Table[] = [];
  const cleaned = text.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/[^\n]*/g, '');
  const models = new Set([...cleaned.matchAll(/\bmodel\s+(\w+)\s*\{/g)].map((m) => m[1]!));
  for (const m of cleaned.matchAll(/\bmodel\s+(\w+)\s*\{([^}]+)\}/g)) {
    const fields: Column[] = [],
      refs = new Map<string, { parent: string; parentKey: string }>();
    validate(!/@@id\s*\(\s*\[[^\]]*,/.test(m[2]!), '暂不支持 Prisma 复合主键。');
    const primary = /@@id\s*\(\s*\[\s*(\w+)\s*\]/.exec(m[2]!)?.[1];
    for (const l of m[2]!
      .replace(/@relation\s*\(([^)]*)\)/g, (_, s: string) => '@relation(' + s.replace(/\s+/g, ' ') + ')')
      .split(/\r?\n/)) {
      const col = /^\s*(\w+)\s+(\w+)(\[\])?/.exec(l);
      if (!col || col[3]) continue;
      if (/\bfields\s*:/.test(l) && /@relation\b/.test(l)) {
        const fk = /\bfields\s*:\s*\[\s*(\w+)\s*\]/.exec(l),
          key = /\breferences\s*:\s*\[\s*(\w+)\s*\]/.exec(l);
        validate(fk && key, 'Prisma 关联需要单列 fields 和 references。');
        refs.set(fk[1]!, { parent: col[2]!, parentKey: key[1]! });
        continue;
      }
      if (models.has(col[2]!)) continue;
      validate(
        dataTypes.test(col[2]!) ||
          numericTypes.test(col[2]!) ||
          new RegExp('\\benum\\s+' + col[2]! + '\\s*\\{').test(cleaned),
        '发现暂不支持的 Prisma 字段，请使用常见标量类型。',
      );
      fields.push({
        name: col[1]!,
        type: col[2]!,
        primary: col[1] === primary || /@id\b/.test(l),
        unique: /@unique\b/.test(l),
        uuid: /@db\.Uuid\b|\buuid\s*\(/i.test(l),
      });
    }
    for (const field of fields) {
      if (refs.has(field.name)) {
        Object.assign(field, refs.get(field.name));
        refs.delete(field.name);
      }
    }
    validate(!refs.size, 'Prisma 关系引用了未声明的标量字段。');
    tables.push({ name: m[1]!, fields });
  }
  return tables;
}
export function parseSchema(text: string): Table[] {
  if (!text.trim()) return structuredClone(sample);
  const output = /\bcreate\s+table\b/i.test(text) ? sqlTables(text) : prismaTables(text);
  validate(
    output.length && output.length <= 12,
    '请提供 1 到 12 个 CREATE TABLE 或 Prisma model，留空可生成订单演练数据。',
  );
  const names = new Map(output.map((t) => [t.name.toLowerCase(), t]));
  validate(names.size === output.length, '表名重复。');
  for (const t of output) {
    validate(
      identifier.test(t.name) &&
        !/^sqlite_|^(?:con|aux|nul|prn|com\d|lpt\d)$/i.test(t.name) &&
        t.fields.length &&
        t.fields.length <= 64 &&
        t.fields.every((f) => identifier.test(f.name)),
      '表名、字段名或数据列不受支持。',
    );
    validate(new Set(t.fields.map((f) => f.name.toLowerCase())).size === t.fields.length, '存在重复字段。');
    validate(t.fields.filter((field) => field.primary).length <= 1, '暂不支持复合主键。');
    for (const f of t.fields) {
      if (!f.parent && /(?:_id|Id)$/.test(f.name)) {
        const name = f.name.replace(/(?:_id|Id)$/, '').toLowerCase();
        const inferred = names.get(name) ?? names.get(name + 's');
        if (
          inferred &&
          inferred !== t &&
          inferred.fields.some((k) => k.primary || k.name.toLowerCase() === 'id')
        )
          f.parent = inferred.name;
      }
      if (!f.parent) continue;
      const table = names.get(f.parent.toLowerCase());
      validate(table, '请提供所有被关联的父表定义。');
      const target = f.parentKey
        ? table.fields.find((k) => k.name.toLowerCase() === f.parentKey!.toLowerCase())
        : table.fields.find((k) => k.primary) || table.fields.find((k) => k.name.toLowerCase() === 'id');
      validate(target, '找不到外键所引用的列，请核对表名与字段名。');
      f.parent = table.name;
      f.parentKey = target.name;
      target.unique = true;
    }
  }
  for (const table of output)
    for (const field of table.fields)
      if (field.parent) {
        const key = names.get(field.parent.toLowerCase())!.fields.find((p) => p.name === field.parentKey)!;
        validate(!key.parent, '暂不支持把另一张表的外键用作主键，请使用独立的单列主键。');
      }
  return output;
}
function rng(seed: string) {
  let a = parseInt(hash(seed).slice(0, 8), 16);
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function csv(v: unknown) {
  const text = String(v ?? '');
  return (
    '"' +
    (/^(?:[\t\r\n]|\s*[=+@-])/.test(text) && typeof v !== 'number' ? "'" : '') +
    text.replaceAll('"', '""') +
    '"'
  );
}
export const csvRow = (row: unknown[]) => row.map(csv).join(',') + '\r\n';
type Generator = (id: number) => Cell;
function makeGenerator(
  t: Table,
  col: Column,
  random: () => number,
  rules: Record<string, unknown>,
  count: number,
): Generator {
  const key = col.name.toLowerCase(),
    rule = rules[t.name + '.' + col.name];
  const unique = col.primary || col.unique || key === 'id' || /serial/i.test(col.type);
  if (rule !== undefined) {
    if (Array.isArray(rule)) {
      validate(
        rule.length &&
          rule.length <= 2000 &&
          rule.every(
            (x) =>
              (typeof x === 'string' && x.length <= 300) ||
              typeof x === 'boolean' ||
              (typeof x === 'number' && Number.isFinite(x)),
          ),
        '枚举规则须为非空、简短的标量数组。',
      );
      if (unique)
        validate(
          new Set(rule.map((v) => String(typeof v === 'boolean' ? Number(v) : v))).size === rule.length &&
            rule.length >= count,
          '唯一字段的枚举个数不足或存在重复。',
        );
      return unique ? (id) => rule[id - 1]! : () => rule[Math.floor(random() * rule.length)]!;
    }
    const { min, max } = object(rule);
    validate(
      typeof min === 'number' &&
        typeof max === 'number' &&
        Number.isSafeInteger(min) &&
        Number.isSafeInteger(max) &&
        max >= min &&
        Number.isSafeInteger(max - min + 1),
      '范围规则应有合法的整数 min 和 max。',
    );
    validate(!unique || max - min + 1 >= count, '唯一字段的规则范围不足。');
    return unique ? (id) => min + id - 1 : () => min + Math.floor(random() * (max - min + 1));
  }
  if (/uuid/i.test(col.type) || col.uuid)
    return (id) => '00000000-0000-4000-8000-' + String(id).padStart(12, '0');
  if (unique && numericTypes.test(col.type)) return (id) => id;
  if (/email|mail/.test(key)) return (id) => 'demo' + id + '@example.invalid';
  if (/mobile|phone|tel/.test(key)) return (id) => 'TEST-' + String(id).padStart(9, '0');
  if (/order_?no|serial_?no|code|sku/.test(key)) return (id) => 'TEST-' + String(id).padStart(8, '0');
  if (/name|title/.test(key))
    return (id) => (/(user|buyer|customer)/i.test(t.name) ? '测试用户' : '样例') + String(id).padStart(4, '0');
  if (unique) return (id) => col.name + '-' + id;
  if (/status|state/.test(key) && !numericTypes.test(col.type))
    return () => ['paid', 'paid', 'paid', 'pending', 'refunded', 'cancelled'][Math.floor(random() * 6)]!;
  if (/date|time/i.test(col.type) || /_(at|time|date)$/.test(key))
    return () => {
      const iso = new Date(Date.UTC(2026, 0, 1) + Math.floor(random() ** 0.7 * 90 * 86400000)).toISOString();
      return col.type.toLowerCase() === 'date' ? iso.slice(0, 10) : iso;
    };
  if (/bool/i.test(col.type)) return () => (random() > 0.5 ? 1 : 0);
  if (/amount|price|total|fee|cents/.test(key)) return () => 1 + Math.floor(random() ** 2 * 98000);
  if (numericTypes.test(col.type)) return () => Math.floor(random() * 1000);
  if (/json/i.test(col.type)) return () => '{}';
  return (id) => col.name + '-' + id;
}
function sqlType(field: Column) {
  return /^(?:int(?:eger|[248])?|bigint|smallint|tinyint|serial|bigserial|bool(?:ean)?)$/i.test(field.type)
    ? 'INTEGER'
    : numericTypes.test(field.type)
      ? 'REAL'
      : 'TEXT';
}
export async function generate(c: JobContext) {
  const f = c.fields,
    r = c.report;
  const tableInput = f.path ? await readLocal(c.dir, String(f.path), 240000) : String(f.schema || '');
  const tables = parseSchema(tableInput),
    count = num(f.count, 1, 1000000, 100),
    seed = String(f.seed || 'traceway'),
    random = rng(seed);
  const parents = new Set(tables.flatMap((t) => t.fields.map((col) => col.parent).filter(Boolean)));
  const counts = new Map(
    tables.map((t) => [
      t.name,
      parents.has(t.name) && tables.some((x) => x !== t && x.fields.some((f) => f.parent === t.name))
        ? Math.max(1, Math.ceil(count / 8))
        : count,
    ]),
  );
  for (const t of tables)
    for (const col of t.fields)
      if (col.parent && (col.unique || col.primary))
        counts.set(col.parent, Math.max(counts.get(col.parent)!, counts.get(t.name)!));
  const total = [...counts.values()].reduce((a, b) => a + b, 0);
  validate(
    total <= 1300000 && tables.reduce((sum, t) => sum + counts.get(t.name)! * t.fields.length, 0) <= 24000000,
    '总量超过 130 万行或 2400 万个单元格，请减少行数或拆分。',
  );
  let rules: Record<string, unknown> = {};
  if (f.rules) {
    try {
      const config = JSON.parse(String(f.rules));
      if (!config || Array.isArray(config) || typeof config !== 'object') throw Error();
      rules = config;
    } catch {
      throw new InputError('数据规则需要使用 JSON 对象。');
    }
  }
  const generators = new Map<string, Generator>();
  for (const t of tables)
    for (const field of t.fields)
      if (!field.parent)
        generators.set(t.name + '.' + field.name, makeGenerator(t, field, random, rules, counts.get(t.name)!));
  validate(
    Object.keys(rules).every((k) => generators.has(k)),
    '规则包含未知字段或外键。外键根据父表生成，请只为其他字段指定规则。',
  );
  for (const t of tables)
    for (const col of t.fields)
      if (col.parent) {
        const parent = generators.get(col.parent + '.' + col.parentKey)!;
        const max = counts.get(col.parent)!;
        generators.set(
          t.name + '.' + col.name,
          col.unique || col.primary ? (id) => parent(id) : () => parent(1 + Math.floor(random() * max)),
        );
      }
  const sqlite = f.format === 'sqlite',
    ext = sqlite ? 'sqlite' : 'csv';
  let db: import('node:sqlite').DatabaseSync | undefined;
  let n = 0;
  const samples: string[][] = [],
    files: { file: string; title: string }[] = [];
  try {
    if (sqlite) {
      const sqliteModule = await import('node:sqlite').catch(() => undefined);
      validate(sqliteModule?.DatabaseSync, '当前运行时缺少 SQLite，请改用 CSV。');
      db = new sqliteModule.DatabaseSync(path.join(c.directory, 'sample.sqlite'));
      db.exec('PRAGMA foreign_keys=ON; BEGIN IMMEDIATE; PRAGMA defer_foreign_keys=ON;');
      for (const t of tables) {
        const columns = t.fields.map(
          (col) =>
            '"' +
            col.name +
            '" ' +
            sqlType(col) +
            (col.primary ? ' PRIMARY KEY' : col.unique ? ' UNIQUE' : '') +
            (col.parent ? ' REFERENCES "' + col.parent + '"("' + col.parentKey + '")' : ''),
        );
        db.exec('CREATE TABLE "' + t.name + '" (' + columns.join(',') + ')');
      }
    }
    for (const t of tables) {
      const file = t.name + '.csv';
      const cap = counts.get(t.name)!;
      const columns = t.fields.map((e) => e.name);
      const produce = t.fields.map((field) => generators.get(t.name + '.' + field.name)!);
      const statement = db?.prepare(
        'INSERT INTO "' + t.name + '" VALUES (' + columns.map(() => '?').join(',') + ')',
      );
      const writer = sqlite ? undefined : await fs.open(path.join(c.directory, file), 'wx', 0o600);
      let chunk = '\ufeff' + csvRow(columns);
      try {
        for (let id = 1; id <= cap; id++) {
          const row = produce.map((generate) => generate(id));
          if (statement) statement.run(...row.map((v) => (typeof v === 'boolean' ? Number(v) : v)));
          else chunk += csvRow(row);
          if (id <= 3)
            samples.push([
              t.name,
              String(id),
              columns
                .slice(0, 8)
                .map((k, j) => k + '=' + String(row[j]).slice(0, 60))
                .join('  ·  '),
            ]);
          n++;
          if (id % 1000 === 0 || chunk.length > 850000) {
            c.signal.throwIfAborted();
            if (writer) await writer.writeFile(chunk);
            chunk = '';
            if (n % 10000 === 0) c.progress(n.toLocaleString() + ' / ' + total.toLocaleString() + ' 行');
            await tick();
          }
        }
        if (writer && chunk) await writer.writeFile(chunk);
      } finally {
        await writer?.close();
      }
      if (!sqlite) files.push({ file, title: t.name + ' · ' + cap + ' 行' });
    }
    c.signal.throwIfAborted();
    if (db) {
      db.exec('COMMIT');
      db.close();
      db = undefined;
      files.push({ file: 'sample.sqlite', title: '本地 SQLite 样例库' });
    }
  } finally {
    db?.close();
  }
  for (const { file, title } of files) await c.file(file, title);
  r.metrics = [
    { label: '数据表', value: String(tables.length) },
    { label: '写入行数', value: n.toLocaleString() },
    { label: '输出', value: ext.toUpperCase() },
  ];
  r.text =
    '种子 ' +
    safeText(seed, 80) +
    '。按列定义生成独立测试数据，使用单列关联键。未执行原始 SQL、触发器或迁移，不复刻所有业务约束。\n' +
    tables.map((t) => t.name + '  ' + counts.get(t.name) + ' 行').join('\n');
  r.table = { headers: ['表', '行', '样例值'], rows: samples };
}

/** Per-export HMAC permits joins within one result without preserving identifiers
 * across exports. Unknown free text never passes through on source-name heuristics. */
export function maskRows(rows: Record<string, unknown>[], salt = randomBytes(32), extra = '') {
  const normalize = (name: string) =>
    name
      .normalize('NFKC')
      .trim()
      .toLowerCase()
      .replace(/[\s_-]/g, '');
  const privateNames = new Set(
    extra
      .split(/[,，;；\s]+/)
      .filter(Boolean)
      .map(normalize),
  );
  const alias = (v: unknown) =>
    createHmac('sha256', salt)
      .update(typeof v === 'object' ? JSON.stringify(v) : String(v))
      .digest('hex')
      .slice(0, 20);
  const stats = new Map<string, number>();
  let cells = 0;
  const safeField = (k: string) => {
    const h = k.trim();
    validate(
      h.length > 0 &&
        h.length <= 100 &&
        /[\p{Letter}_]/u.test(h) &&
        !/[\x00-\x1f@]|\d{8,}|(?:sk-|gh[oprsu]_)[\w-]{12,}/iu.test(h) &&
        !['constructor', '__proto__', 'prototype'].includes(h),
      '检测到无效列名或疑似个人信息。请使用无敏感内容的表头。',
    );
    return k;
  };
  function hide(k: string, value: unknown, level: number, route: string): unknown {
    validate(++cells <= 800000, '记录字段总数较多，请分批处理。');
    if (value === null || value === undefined || value === '') return value;
    const name = normalize(k);
    const redact = (v: unknown) => {
      stats.set(k, (stats.get(k) || 0) + 1);
      return v;
    };
    if (level > 7) return redact('[已省略]');
    if (
      /password|passwd|pwd$|token|auth|secret|cookie|apikey|privatekey|credential|密钥|密码|证件照|口令|访问令牌|验证码|accesskey|sessionkey|passphrase|银行卡密码/.test(
        name,
      )
    )
      return redact('[已移除]');
    if (privateNames.has(name) || privateNames.has(normalize(route))) return redact('字段_' + alias(value));
    if (Array.isArray(value)) {
      validate(value.length <= 5000, '嵌套列表较长，请先拆分数据。');
      return value.map((v) => hide(k, v, level + 1, route));
    }
    if (value instanceof Date) return redact(value.toISOString().slice(0, 7));
    if (ArrayBuffer.isView(value)) return redact('[二进制内容已省略]');
    if (typeof value === 'object')
      return Object.fromEntries(
        Object.entries(value).map(([key, v]) => [safeField(key), hide(key, v, level + 1, route + '.' + key)]),
      );
    if (/email|mail|邮箱/.test(name)) return redact(alias(value) + '@example.invalid');
    if (/mobile|phone|telephone|^tel$|手机|电话/.test(name)) return redact('TEL_' + alias(value));
    if (
      /姓名|昵称|身份证|证件|地址|联系|银行|银行卡|用户|客户|账户|账号|编号|单号|姓名|姓名拼音|姓名缩写|真实名|经度|纬度|车牌|邮编|(?:id|uid|uuid|name|addr|address|address\d+|zipcode|zip|contact|person|cardno|serialno|firstname|lastname|passport|surname|account|login|identifier|licenseplate|ssn|cardnumber|customerno|orderno|customer|latitude|longitude|lat|lng|ip|ipaddress|dob|birthdate)$|idnumber|identity|nationalid/.test(
        name,
      )
    )
      return redact('ID_' + alias(value));
    if (typeof value === 'boolean') return value;
    if (
      typeof value === 'number' &&
      Number.isFinite(value) &&
      Math.abs(value) < 1e9 &&
      /^(?:amount|quantity|qty|num|count|price|cost|sum|subtotal|total|tax|totalprice|totalamount|fee|discount|rate|balance|stock|score|agegroup|duration|latency|size|weight|height|width|value|status|state|enabled|金额|价格|总额|库存|数量|折扣|状态)(?:cents|ms|bytes|分|元)?$/.test(
        name,
      )
    )
      return value;
    if (typeof value === 'string') {
      if (
        /^(?:status|state|type|状态)$/.test(name) &&
        /^(?:active|pending|enabled|disabled|inactive|closed|open|paid|unpaid|failed|refunded|cancelled|canceled|created|shipped|delivered|completed|success|error|已支付|未支付|已退款|已撤销|已完成|待支付|正常|异常|成功|失败)$/i.test(
          value,
        )
      )
        return value;
      if (
        /^(?:amount|quantity|qty|count|price|cost|subtotal|total|tax|fee|discount|rate|balance|stock|金额|价格|总额|库存|数量|折扣)(?:cents|分|元)?$/.test(
          name,
        ) &&
        /^-?\d{1,8}(?:\.\d{1,4})?$/.test(value)
      )
        return value;
      if (
        /^(?:createdat|updatedat|date|timestamp|日期|创建时间|更新时间)$/.test(name) &&
        /^\d{4}-(?:0[1-9]|1[0-2])-\d{2}(?:T|\s|$)/.test(value)
      )
        return redact(value.slice(0, 7));
    }
    return redact('值_' + alias(value));
  }
  const data = rows.map((row) =>
    Object.fromEntries(Object.entries(row).map(([k, v]) => [safeField(k), hide(k, v, 0, k)])),
  );
  return { data, stats: [...stats] };
}
export async function mask(c: JobContext) {
  const f = c.fields,
    r = c.report;
  let data: Record<string, unknown>[] = [];
  if (f.source === 'postgres') {
    const dsn = process.env.TRACEWAY_READONLY_PG,
      view = process.env.TRACEWAY_READONLY_VIEW || '';
    validate(
      dsn && /^[a-z_][a-z0-9_]{0,60}(\.[a-z_][a-z0-9_]{0,60})?$/i.test(view),
      '请配置只读 PostgreSQL 连接和指定的脱敏视图。',
    );
    const columns = String(process.env.TRACEWAY_READONLY_COLUMNS || '')
      .split(',')
      .map((v) => v.trim())
      .filter(Boolean);
    validate(
      columns.length &&
        columns.length <= 32 &&
        columns.every((k) => identifier.test(k)) &&
        new Set(columns).size === columns.length,
      '请配置不重复的允许导出列名。',
    );
    const limit = num(f.count, 1, 1000, 100);
    try {
      const { default: postgres } = await import('postgres');
      const sql = postgres(dsn, {
        max: 1,
        connect_timeout: 6,
        idle_timeout: 5,
        prepare: false,
        onnotice: () => {},
      });
      try {
        c.signal.throwIfAborted();
        await sql.begin('read only', async (tx) => {
          await tx.unsafe("set local statement_timeout = '6s'");
          const source = view
            .split('.')
            .map((id) => '"' + id + '"')
            .join('.');
          const rows = await tx.unsafe(
            'SELECT ' + columns.map((k) => '"' + k + '"').join(',') + ' FROM ' + source + ' LIMIT ' + limit,
          );
          c.signal.throwIfAborted();
          data = rows.map((v) => Object.fromEntries(columns.map((k) => [k, v[k]])));
        });
      } finally {
        await sql.end({ timeout: 1 });
      }
    } catch {
      throw new InputError('无法从只读视图读取，请核对连接、授权、字段与超时。未将原始行写入磁盘。');
    }
  } else {
    const raw =
      f.source === 'local' ? await readLocal(c.dir, String(f.value || ''), 3000000) : String(f.value || '');
    validate(raw.trim(), '请粘贴 JSON 数组或带标题的 CSV。');
    try {
      if (/^\s*[\[{]/.test(raw)) {
        const parsed = JSON.parse(raw.replace(/^\uFEFF/, ''));
        data = Array.isArray(parsed) ? parsed : [parsed];
      } else
        data = parseCSV(raw, {
          columns: (header: string[]) => {
            const normalized = header.map((k) => k.trim());
            if (
              !normalized.length ||
              normalized.some((k) => !k || ['constructor', '__proto__', 'prototype'].includes(k)) ||
              new Set(normalized).size !== header.length
            )
              throw Error();
            return normalized;
          },
          skip_empty_lines: true,
          bom: true,
          trim: true,
          max_record_size: 100000,
          relax_column_count: false,
        }) as Record<string, unknown>[];
    } catch {
      throw new InputError('数据格式不正确，请使用有效的 JSON 或带唯一表头且列数一致的 CSV。');
    }
  }
  validate(
    data.length > 0 &&
      data.length <= 50000 &&
      data.every(
        (row) => row !== null && typeof row === 'object' && !Array.isArray(row) && Object.keys(row).length > 0,
      ),
    '请提供 1 至 50000 行非空的对象记录。',
  );
  c.signal.throwIfAborted();
  const { data: clean, stats } = maskRows(data, undefined, String(f.extra || ''));
  data = [];
  const columns = Object.keys(clean[0]!).slice(0, 10);
  r.table = {
    headers: columns,
    rows: clean
      .slice(0, 6)
      .map((row) =>
        columns.map((k) =>
          safeText(typeof row[k] === 'object' ? JSON.stringify(row[k]) : String(row[k] ?? ''), 100),
        ),
      ),
  };
  r.metrics = [
    { label: '处理行数', value: String(clean.length) },
    { label: '处理字段', value: String(stats.length) },
    { label: '替换次数', value: String(stats.reduce((n, entry) => n + entry[1], 0)) },
  ];
  r.text =
    '同一批次内相同标识保持关联，跨批次使用新随机盐。未知自由文本也会替换。保留的业务数值、状态与字段组合仍需人工复核。\n' +
    stats
      .slice(0, 60)
      .map((v) => v.join(' × '))
      .join('、');
  if (!stats.length) r.status = 'attention';
  c.signal.throwIfAborted();
  await c.file('masked.json', '脱敏后 JSON', JSON.stringify(clean, null, 2));
}
