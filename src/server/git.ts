import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { Changes, EditLine } from '../shared/model';
import { InputError } from './input';

const run = promisify(execFile);
type Hunk = { start: number; end: number; lines: EditLine[] };
export function pickHunk(text: string, line: number) {
  const hunks: Hunk[] = [];
  let current: Hunk | undefined;
  let plus = 0,
    minus = 0,
    prev = 0,
    next = 0;
  for (const row of text.split(/\r?\n/)) {
    const header = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(row);
    if (header) {
      prev = Number(header[1]);
      next = Number(header[2]);
      current = { start: next, end: next + Math.max(0, Number(header[3] || 1) - 1), lines: [] };
      hunks.push(current);
      continue;
    }
    if (!current || !/^[+ -]/.test(row)) continue;
    const kind = row[0] === '+' ? 'add' : row[0] === '-' ? 'remove' : 'same';
    if (kind === 'add') plus++;
    if (kind === 'remove') minus++;
    current.lines.push({
      kind,
      text: row.slice(1, 801),
      oldNo: kind === 'add' ? undefined : prev++,
      newNo: kind === 'remove' ? undefined : next++,
    });
  }
  const gap = (h: Hunk) => Math.max(h.start - line, line - h.end, 0);
  const nearest = hunks.sort((a, b) => gap(a) - gap(b))[0];
  const lines = nearest?.lines ?? [];
  const focus = lines.findIndex((l) => (l.newNo ?? -1) >= line);
  const start = Math.max(0, Math.min(lines.length - 96, (focus < 0 ? lines.length - 1 : focus) - 42));
  return {
    plus,
    minus,
    parts: hunks.length,
    near: !!nearest && gap(nearest) === 0,
    truncated: lines.length > 96,
    lines: lines.slice(start, start + 96),
  };
}

export async function changes(
  root: string,
  file: string,
  line: number,
  mode: 'working' | 'commit',
): Promise<Changes> {
  const args = ['--no-pager', '-C', root, '--no-optional-locks', '--literal-pathspecs'];
  const git = async (...extra: string[]) =>
    (
      await run('git', [...args, ...extra], {
        timeout: 3700,
        windowsHide: true,
        maxBuffer: 1200000,
        encoding: 'utf8',
      })
    ).stdout;
  const empty = (why: string): Changes => ({ mode, ...pickHunk('', line), why });
  try {
    await git('rev-parse', '--is-inside-work-tree');
  } catch {
    return empty('该目录没有可读取的 Git 工作区。');
  }
  try {
    await git('ls-files', '--error-unmatch', '--', file);
  } catch {
    return empty('这个文件尚未加入 Git，暂时没有可比较的版本。');
  }
  try {
    const log = await git('log', '-1', '--format=%h%x00%as%x00%s', '--', file);
    const [hash, date, title] = log.trim().split('\0');
    const options = ['--no-ext-diff', '--no-textconv', '--no-color', '--unified=4'];
    if (mode === 'commit' && !hash) return empty('当前文件没有提交记录。');
    const text =
      mode === 'commit'
        ? await git('show', '--format=', '--first-parent', ...options, hash!, '--', file)
        : await git('diff', ...options, 'HEAD', '--', file);
    const delta = pickHunk(text, line);
    const why = !delta.parts
      ? mode === 'working'
        ? '当前文件与 HEAD 一致，没有本地差异。'
        : '本次提交未提供可显示的文本差异。'
      : undefined;
    return {
      mode,
      ...delta,
      commit: hash ? { hash, date: date ?? '', title: title?.slice(0, 180) || '' } : undefined,
      why,
    };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER')
      return empty('文件差异较大，请在编辑器中查看完整改动。');
    throw new InputError('无法读取 Git 差异，请确认当前仓库已有提交。');
  }
}
