import { stackFrames } from '../shared/stack';
import { scrub } from '../shared/privacy';
import type { Kind, Frame } from '../shared/model';

export interface LogEntry {
  kind: Kind;
  message: string;
  frames: Frame[];
  stack?: string;
}
function compiler(line: string): LogEntry | undefined {
  const ts = line.match(
    /^(.+?\.[cm]?[jt]sx?)(?:\((\d+),(\d+)\)|:(\d+):(\d+))\s*:?\s*(?:-\s*)?error\s+(TS\d+):\s*(.*)$/i,
  );
  if (ts)
    return {
      kind: 'build',
      message: ts[6] + ' · ' + ts[7],
      frames: [{ file: ts[1]!, line: Number(ts[2] || ts[4]), column: Number(ts[3] || ts[5]) }],
    };
  const gcc = line.match(
    /^(.+?\.[a-zA-Z0-9]+):(\d+)(?::(\d+))?:\s*(?:fatal\s+)?error(?:\[[^\]]+\])?:\s*(.*)$/i,
  );
  if (gcc)
    return {
      kind: 'build',
      message: gcc[4]!,
      frames: [{ file: gcc[1]!, line: Number(gcc[2]), column: Number(gcc[3]) || undefined }],
    };
}
// Parse only recognized diagnostic blocks for automatic imports. A manual paste may also be free text.
export function splitLog(text: string, manual = false): LogEntry[] {
  const clean = text
    .slice(-80000)
    .replace(/\u001b\[[\d;?]*[a-z]/gi, '')
    .replace(/^\uFEFF/, '');
  const lines = clean.split(/\r?\n/).map((line) => line.slice(0, 3000));
  const result: LogEntry[] = [];
  const err =
    /^(?:(?:Uncaught(?: \(in promise\))?|Caused by:)\s+)?(?:[\w.]*?(?:Error|Exception)|AssertionError(?:\s+\[\w+\])?):\s*\S/i;
  let previous = '';
  for (let i = 0; i < lines.length && result.length < 40; i++) {
    const line = lines[i]!.trim();
    if (!line) continue;
    const build = compiler(line);
    if (build) {
      result.push(build);
      previous = '';
      continue;
    }
    if (line.startsWith('Traceback (most recent call last)')) {
      const start = i;
      while (i + 1 < lines.length && i - start < 80) {
        i++;
        if (err.test(lines[i]!.trim())) break;
      }
      const stack = lines.slice(start, i + 1).join('\n');
      result.push({
        kind: 'exception',
        message: lines[i]!.trim() || 'Python Traceback',
        frames: stackFrames(stack),
      });
      previous = '';
      continue;
    }
    if (err.test(line)) {
      const start = i;
      while (i + 1 < lines.length && i - start < 36) {
        const next = lines[i + 1]!.trim();
        if (!next || err.test(next) || compiler(next)) break;
        if (!/^(?:at\s+|[\w.$]*@(?:https?|file|webpack)|File:\s*)/.test(next) && !stackFrames(next).length)
          break;
        i++;
      }
      const stack = lines.slice(start, i + 1).join('\n');
      const frames = stackFrames(stack);
      result.push({ kind: 'exception', message: line, frames: frames.length ? frames : stackFrames(previous) });
      previous = '';
      continue;
    }
    if (
      /^(?:GET|PUT|POST|PATCH|DELETE|HEAD|OPTIONS)\s+(?:https?:\/\/|\/)\S+\s+(?:HTTP\/[\d.]+\s+)?[45]\d\d\b/i.test(
        line,
      )
    ) {
      let end = i;
      while (end + 1 < lines.length && lines[end + 1]!.trim().startsWith('at ') && end - i < 20) end++;
      const stack = lines.slice(i, end + 1).join('\n');
      result.push({ kind: 'request', message: line, frames: stackFrames(stack), stack: scrub(line) });
      i = end;
      previous = '';
      continue;
    }
    previous = line;
  }
  if (!result.length && manual && clean.trim())
    result.push({ kind: 'exception', message: clean.trim().split(/\r?\n/)[0]!, frames: stackFrames(clean) });
  return result.map((r) => ({ ...r, message: scrub(r.message) })).filter((r) => r.message);
}
