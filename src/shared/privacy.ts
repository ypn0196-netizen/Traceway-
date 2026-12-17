// Only origin and path are relevant to a location. Never retain input values or URL parameters.
export function address(input: unknown, base?: string): string {
  if (typeof input !== 'string' || !input.trim()) return '';
  try {
    const u = new URL(input, base && /^https?:\/\//i.test(base) ? base : undefined);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
    return (u.origin + u.pathname).slice(0, 1024);
  } catch {
    return input.startsWith('/') && !input.startsWith('//') ? input.split(/[?#]/, 1)[0]!.slice(0, 1024) : '';
  }
}
export function pathname(input?: string): string {
  if (!input) return '';
  try {
    return new URL(input, 'http://local').pathname;
  } catch {
    return '';
  }
}
export function scrub(value: unknown, max = 900): string {
  if (typeof value !== 'string') return '';
  return value
    .slice(0, 16000)
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/gu, '')
    .replace(/https?:\/\/[^\s"'<>)}\]]+/gi, (s) => {
      const suffix = s.match(/:(\d+):(\d+)$/)?.[0];
      return suffix ? address(s.slice(0, -suffix.length)) + suffix : address(s);
    })
    .replace(
      /((?:^|[\s"'({,])(?:authorization|cookie|set-cookie|password|passcode|passwd|secret|token|access[_-]?token|refresh[_-]?token|api[_-]?key|credential|session[_-]?id|email|phone|mobile)["']?\s*[:=]\s*)(?:"[^"\n]*"|'[^'\n]*'|[^,\n}]+)/gim,
      '$1[已隐藏]',
    )
    .replace(/\b(?:Bearer|Basic)\s+[\w.+/=-]+/gi, '[已隐藏]')
    .replace(/\beyJ[\w-]{8,}\.[\w-]+\.[\w-]+/g, '[已隐藏]')
    .replace(/[\w.%+-]+@[\w.-]+\.[A-Za-z]{2,}/g, '[邮箱]')
    .replace(/(\b1[3-9]\d{9}\b)/g, '[手机号]')
    .replace(/((?:^|[\s(])\/[^\s?#]*)[?#][^\s)]*/g, '$1')
    .trim()
    .slice(0, max);
}
export function safeFile(name: string): string {
  let file = name.trim().replace(/\\/g, '/').split(/[?#]/, 1)[0]!;
  if (/^https?:/i.test(file)) file = address(file);
  if (/^(?:chrome|moz)-extension:|^data:|^node:|^blob:/i.test(file)) return '';
  return file.slice(0, 600);
}
export function errorText(value: unknown): string {
  if (!value || typeof value !== 'object') return '';
  const item = value as Record<string, unknown>;
  const safe: string[] = [];
  for (const key of ['code', 'error', 'message', 'detail', 'title', 'reason']) {
    const v = item[key];
    if (typeof v === 'string' && v.length < 550 && !safe.includes(v)) safe.push(v);
    if (key === 'error' && v && typeof v === 'object') {
      const inner = (v as Record<string, unknown>).message;
      if (typeof inner === 'string') safe.push(inner);
    }
  }
  return scrub(safe.join(' · '), 480);
}
