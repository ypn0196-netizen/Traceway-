import { randomUUID } from 'node:crypto';
import {
  kinds,
  type Channel,
  type Crumb,
  type Frame,
  type Kind,
  type Observation,
  type Rule,
  type Level,
} from '../shared/model';
import { address, safeFile, scrub } from '../shared/privacy';
import { stackFrames } from '../shared/stack';

export class InputError extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}
export function validate(condition: unknown, msg: string, status = 400): asserts condition {
  if (!condition) throw new InputError(msg, status);
}
export function object(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
const smallId = (value: unknown) =>
  typeof value === 'string' && /^[a-z0-9:@_.-]{1,100}$/i.test(value) ? value : undefined;
function frame(value: unknown): Frame[] {
  const f = object(value);
  const file = typeof f.file === 'string' ? safeFile(f.file) : '';
  const line = Number(f.line);
  const column = Number(f.column);
  if (!file || !Number.isInteger(line) || line < 1 || line > 1e8) return [];
  return [
    {
      file,
      line,
      column: Number.isInteger(column) && column > 0 && column < 1e8 ? column : undefined,
      fn: scrub(f.fn, 90) || undefined,
    },
  ];
}
function crumbs(input: unknown, at: number): Crumb[] {
  return Array.isArray(input)
    ? input.slice(-12).flatMap((item) => {
        const raw = object(item);
        const label = scrub(raw.label, 140);
        const kind = raw.kind as Crumb['kind'];
        if (!label || !['navigation', 'request', 'click', 'interaction'].includes(kind)) return [];
        const stamp = Number(raw.at);
        return [{ at: stamp > 0 && stamp <= at + 60_000 ? stamp : at, kind, label }];
      })
    : [];
}
export function parseEvent(input: unknown, channel: Channel, at: number): Observation {
  const raw = object(input);
  const page = address(raw.page);
  const url = address(raw.url, page);
  const stack = typeof raw.stack === 'string' ? raw.stack.slice(0, 30000) : '';
  const paste = channel === 'paste';
  const requestLine =
    paste || raw.log === true
      ? stack.match(
          /(?:^|\s)(GET|PUT|POST|PATCH|DELETE|HEAD|OPTIONS)\s+((?:https?:\/\/|\/)[^\s]+)\s+(?:HTTP\/[\d.]+\s+)?([1-5]\d\d)\b/im,
        )
      : undefined;
  const kind = requestLine ? 'request' : ((raw.kind ?? (paste ? 'exception' : undefined)) as Kind);
  validate(kinds.includes(kind), '不支持的问题类型');
  const event: Observation = {
    uid: smallId(raw.uid) ?? randomUUID(),
    at,
    channel,
    kind,
    page,
    message: scrub(
      raw.message ||
        (paste
          ? stack
              .split(/\r?\n/)
              .map((s) => s.trim())
              .find((s) => s && !s.startsWith('at '))
          : ''),
      1100,
    ),
    frames:
      Array.isArray(raw.frames) && raw.frames.length
        ? raw.frames.slice(0, 12).flatMap(frame)
        : stackFrames(stack),
    crumbs: crumbs(raw.crumbs, at),
    interaction: smallId(raw.interaction),
    trace: smallId(raw.trace),
    element: scrub(raw.element, 150) || undefined,
    layout: scrub(raw.layout, 500) || undefined,
    related: typeof raw.related === 'string' && /^TW-\d+$/.test(raw.related) ? raw.related : undefined,
    expected: scrub(raw.expected, 500) || undefined,
  };
  if (typeof raw.capturedAt === 'number' && Math.abs(at - raw.capturedAt) < 86400000)
    event.capturedAt = raw.capturedAt;
  if (kind === 'request' || kind === 'slow') {
    const method = String(requestLine?.[1] ?? raw.method ?? 'GET').toUpperCase();
    const status = Number(requestLine?.[3] ?? raw.status);
    validate(
      /^[A-Z]{2,16}$/.test(method) &&
        (requestLine || url) &&
        Number.isInteger(status) &&
        (status === 0 || (status >= 100 && status <= 599)),
      '请提供有效的请求地址、方法和状态码',
    );
    event.url = requestLine ? address(requestLine[2], page) : url;
    validate(event.url, '请求地址格式错误');
    event.method = method;
    event.status = status;
    if (typeof raw.duration === 'number' && Number.isFinite(raw.duration) && raw.duration >= 0) {
      event.duration = Math.min(86400000, Math.round(raw.duration));
    }
    if (Array.isArray(raw.fields)) {
      event.fields = raw.fields
        .filter(
          (x): x is string =>
            typeof x === 'string' &&
            /^[a-zA-Z_][\w.-]{0,47}$/.test(x) &&
            !/cookie|authorization|password|secret|token|api[-_]?key/i.test(x),
        )
        .slice(0, 16);
    }
    event.ok = raw.ok === true && status >= 200 && status < 300 && kind === 'request';
    event.message ||= status ? 'HTTP ' + status : '未收到 HTTP 响应';
  } else if (kind === 'resource') {
    event.url = url;
  }
  validate(event.message.length > 0, '请输入问题描述或错误原文');
  return event;
}

export function parseRule(input: unknown, file = false): Rule {
  const r = object(input),
    m = object(r.match);
  const name = scrub(r.name, 70),
    hint = scrub(r.hint, 500);
  const kind = m.kind as Kind | undefined;
  const path = typeof m.path === 'string' ? m.path.trim().slice(0, 200) : '';
  const contains = scrub(m.contains, 160);
  const status = m.status === undefined || m.status === '' ? undefined : Number(m.status);
  validate(name && hint, '请填写规则名称和排查建议');
  validate(!kind || kinds.includes(kind), '规则中的问题类型无效');
  validate(
    !path || (path.startsWith('/') && !/[?#\s]/.test(path) && (path.match(/\*/g)?.length ?? 0) <= 10),
    '使用以 / 开头的路径，可用 * 匹配任意内容',
  );
  validate(
    status === undefined || (Number.isInteger(status) && (status === 0 || (status >= 100 && status < 600))),
    '状态码无效',
  );
  validate(kind || contains || path || status !== undefined, '请至少填写一个匹配条件');
  validate(!r.level || ['P0', 'P1', 'P2', 'P3'].includes(String(r.level)), '优先级无效');
  return {
    id: file ? 'file-' + (smallId(r.id) ?? name) : (smallId(r.id) ?? randomUUID()),
    name,
    match: { kind: kind || undefined, status, path: path || undefined, contains: contains || undefined },
    hint,
    owner: scrub(r.owner, 48) || undefined,
    verify: scrub(r.verify, 320) || undefined,
    level: (r.level || undefined) as Level | undefined,
    disabled: r.disabled === true,
    fromFile: file,
  };
}
