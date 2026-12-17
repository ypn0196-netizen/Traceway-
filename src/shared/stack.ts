import type { Frame } from './model';
import { safeFile, scrub } from './privacy';

// Read V8, Firefox, a bare path:line, and common Python frames without relying on the host OS.
export function stackFrames(input: string): Frame[] {
  const result: Frame[] = [];
  const lines = input.slice(0, 30000).split(/\r?\n/).slice(0, 100);
  if (lines.some((s) => s.includes('Traceback (most recent call last)'))) lines.reverse();
  for (const raw of lines) {
    const item = raw
      .trim()
      .slice(0, 2400)
      .replace(/^(?:at\s+(?:async\s+)?|File:\s*)/, '');
    const py = item.match(/^File "([^"]+)", line (\d+)(?:, in (.+))?/);
    const ts = item.match(/^(.+\.[cm]?[jt]sx?)\((\d+),(\d+)\):\s*(?:error|warning)\b/i);
    const match = item.match(/:(\d+)(?::(\d+))?\)?$/);
    if (!py && !match && !ts) continue;
    const prefix = item.slice(0, match?.index);
    const call =
      prefix.match(/^(.+?)\s+\((.+)$/) ??
      prefix.match(/^([^@]*)@((?:https?|file|webpack(?:-internal)?):\/\/.+)$/);
    const file = safeFile(py?.[1] ?? ts?.[1] ?? call?.[2] ?? prefix);
    if (!py && !/\.[\w-]+$/i.test(file) && !/^https?:\/\/.+\//i.test(file)) continue;
    const line = Number(py?.[2] ?? ts?.[2] ?? match?.[1]);
    const column = Number(ts?.[3] ?? match?.[2]) || undefined;
    const fn = scrub(py?.[3] ?? call?.[1], 96);
    if (
      !file ||
      !Number.isSafeInteger(line) ||
      line < 1 ||
      line > 1e8 ||
      /(?:^|\/)(?:traceway-probe\.js|node_modules\/|\.vite\/deps\/)|^internal\//.test(file)
    )
      continue;
    result.push({ file, line, column, fn: fn || undefined });
    if (result.length === 12) break;
  }
  return result;
}
