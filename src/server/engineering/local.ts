import semver from 'semver';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs/promises';
import { existsSync, lstatSync, realpathSync } from 'node:fs';
import { spawn, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createTwoFilesPatch } from 'diff';
import { scrub } from '../../shared/privacy';
import { checkLabels, type ProjectTarget, type Finding, type Report } from '../../shared/engineering';
import { InputError, validate, object } from '../input';
import { underneath } from '../dsh';

export const hash = (v: string | Buffer) => createHash('sha256').update(v).digest('hex');
export const slash = (s: string) => s.replaceAll('\\', '/');
const stripAnsi = (s: string) => s.replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, '');
const privateKey = /-----BEGIN (?:[A-Z0-9 ]*PRIVATE KEY|OPENSSH PRIVATE KEY)-----/i;
const tokenLike = /\b(?:sk-|gh[pousr]_|github_pat_|AKIA|xox[bpars]-|glpat-|npm_)[a-zA-Z0-9_-]{12,}\b/g;
const assignment =
  /(?:^|[\s"'({,.:+/-])(?:authorization|cookie|set-cookie|password|passwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token|client[_-]?secret|private[_-]?key|credential|connection[_-]?string|database[_-]?url|token|[\w-]+_(?:TOKEN|SECRET|PASSWORD|KEY))["']?\s*[:=]\s*['"]?[^\s"',;})]{4,}/im;
const tokenCheck = new RegExp(tokenLike.source);
export function likelySecret(value: string) {
  return (
    privateKey.test(value) ||
    tokenCheck.test(value) ||
    assignment.test(value) ||
    /(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|rediss?|https?):\/\/[^\s/@:]+:[^\s/@]+@/i.test(value)
  );
}
export const safeText = (v: unknown, limit = 1200) =>
  scrub(
    stripAnsi(String(v ?? ''))
      .slice(0, 16000)
      .replace(
        /-----BEGIN [^\r\n]*PRIVATE KEY-----[\s\S]*?(?:-----END [^\r\n]*PRIVATE KEY-----|$)/gi,
        '[已隐藏私钥]',
      )
      .replace(/((?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|rediss?|https?):\/\/)[^\s/@]+@/gi, '$1[已隐藏]@')
      .replace(
        /((?:^|[\s"'({,.:+/-])(?:[\w-]+_(?:TOKEN|SECRET|PASSWORD|KEY)|client[_-]?secret|auth[_-]?token|private[_-]?key|connection[_-]?string|database[_-]?url)["']?\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s;,}]+)/gim,
        '$1[已隐藏]',
      ),
    limit,
  )
    .replace(/\b\d{17}[\dX]\b/gi, '[证件号]')
    .replace(tokenLike, '[密钥]');
export const num = (v: unknown, min: number, max: number, def: number) =>
  Number.isFinite(Number(v)) && v !== '' ? Math.max(min, Math.min(max, Math.floor(Number(v)))) : def;
export const flagged = (f: string) =>
  /(?:^|[\\/])(?:\.env(?:\.|$)|\.git(?:[\\/]|$)|\.ssh(?:[\\/]|$)|\.aws(?:[\\/]|$)|\.gnupg(?:[\\/]|$)|\.npmrc$|\.yarnrc(?:\.yml)?$|\.pypirc$|\.netrc$|\.pgpass$|id_(?:rsa|ed25519|dsa|ecdsa)|credentials?(?:\.|[\\/]|$)|secrets?(?:\.|[\\/]|$)|service[-_]account(?:\.|[\\/]|$)|[^\\/]*\.(?:pem|key|p12|pfx|kdbx|jks|keystore|ovpn)$)/i.test(
    f,
  );
export const ignored = new Set([
  '.git',
  'node_modules',
  '.pnpm-store',
  '.next',
  'coverage',
  'dist',
  'release',
  'build',
  'out',
  'vendor',
  '.venv',
  'venv',
  '.run',
  'target',
  'node-compile-cache',
  '.cache',
  '.traceway',
  '.dsh-lens',
  '.idea',
  '.vscode',
  '__pycache__',
]);
export function restrictPath(file: string) {
  return (
    flagged(file) ||
    /(?:^|[\\/])(?:application[-.]prod(?:uction)?\.(?:ya?ml|properties)|(?:config[.\\/-])?(?:prod|production)\.(?:[cm]?[jt]s|json|ya?ml)|\.env\.production|.*(?:secret|credential|private[_-]?key|service[_-]?account).*\.(?:json|ya?ml|toml|ini|cfg))$/i.test(
      file,
    )
  );
}
function pathParts(v: string) {
  return slash(v)
    .split('/')
    .filter((part) => part !== '.' && part !== '');
}
function validRelative(v: string) {
  return (
    typeof v === 'string' &&
    !/[\u0000-\u001f:<>|?*"]|^[/\\]/.test(v) &&
    pathParts(v).every(
      (p) => p !== '..' && !/[. ]$/.test(p) && !/^(?:aux|nul|prn|con|lpt[1-9]|com[1-9])(?:\.|$)/i.test(p),
    )
  );
}
export function subpath(root: string, relative: string, allowSecret = false) {
  validate(path.isAbsolute(root) && validRelative(relative), '请使用当前项目内的相对路径。');
  const full = path.resolve(root, relative || '.');
  validate(underneath(root, full) && (allowSecret || !flagged(relative)), '此路径不在允许的项目范围内。');
  return full;
}
export async function localPath(
  root: string,
  relative: string,
  kind: 'file' | 'dir' = 'file',
  limit = 4 * 1024 * 1024,
) {
  const base = await fs.realpath(root);
  const full = subpath(base, relative);
  const real = await fs.realpath(full).catch(() => '');
  validate(
    real && underneath(base, real) && !flagged(path.relative(base, real)) && path.relative(real, full) === '',
    '文件不存在或指向了其他目录。',
  );
  const info = await fs.lstat(full);
  validate(
    !info.isSymbolicLink() && (kind === 'dir' ? info.isDirectory() : info.isFile() && info.size <= limit),
    '目标类型不符，或文件超出大小限制。',
  );
  return real;
}
export async function readLocal(root: string, relative: string, limit = 4 * 1024 * 1024) {
  return fs.readFile(await localPath(root, relative, 'file', limit), 'utf8');
}
export async function readOptional(root: string, relative: string, limit?: number) {
  return readLocal(root, relative, limit).catch(() => '');
}
export function inside(root: string, entry: string) {
  try {
    return underneath(realpathSync(root), realpathSync(entry));
  } catch {
    return false;
  }
}

const locks = [
  'pnpm-lock.yaml',
  'package-lock.json',
  'yarn.lock',
  'bun.lock',
  'bun.lockb',
  'npm-shrinkwrap.json',
];
const runnerFiles = [
  ...locks,
  'package.json',
  'pnpm-workspace.yaml',
  '.npmrc',
  '.yarnrc.yml',
  '.yarnrc',
  '.pnpmfile.cjs',
  'pnpmfile.cjs',
  '.nvmrc',
  '.node-version',
  'bunfig.toml',
];
const runnerNames = new Set(runnerFiles);
export const protectedBenchmark = (f: string, allowTests = false) => {
  const name = path.posix.basename(slash(f)).toLowerCase();
  return (
    runnerNames.has(name) ||
    /^(?:tsconfig|jsconfig|vite(?:st)?|webpack|babel|jest|playwright|eslint|rollup|esbuild|turbo|nx|ava|mocha|karma|prettier)(?:[.-].+)?$/.test(
      name,
    ) ||
    /(?:^|[\\/])(?:bench(?:mark)?s?|perf(?:ormance)?|scripts|tools)(?:[\\/.+-]|$)/i.test(f) ||
    (!allowTests &&
      /(?:^|[\\/_.-])(?:__tests__|tests?|specs?|e2e|fixtures?|unit|integration|__snapshots__)(?:[\\/_.-]|$)/i.test(
        f,
      ))
  );
};
function scopedEntry(root: string, file: string, writing: boolean, allowTests = false) {
  try {
    if (
      !path.isAbsolute(root) ||
      typeof file !== 'string' ||
      !file ||
      pathParts(file).some((x) => x === '..') ||
      /^(?:\\\\|\/\/)/.test(file)
    )
      return false;
    const base = realpathSync(root),
      full = path.resolve(base, file),
      rel = path.relative(base, full);
    if (!validRelative(rel) || !underneath(base, full) || restrictPath(rel)) return false;
    if (writing && (!rel || protectedBenchmark(rel, allowTests))) return false;
    let current = base;
    const pieces = pathParts(rel);
    if (pieces.some((part) => ignored.has(part.toLowerCase()) || part.startsWith('.'))) return false;
    for (const [index, part] of pieces.entries()) {
      current = path.join(current, part);
      const st = lstatSync(current, { throwIfNoEntry: false });
      if (!st) return writing;
      if (st.isSymbolicLink() || !inside(base, current) || path.relative(realpathSync(current), current) !== '')
        return false;
      if (index === pieces.length - 1 && st.isFile()) return st.nlink === 1;
      if (!st.isDirectory()) return false;
    }
    return !writing;
  } catch {
    return false;
  }
}
export function candidateWriteAllowed(root: string, file: string, options: { allowTests?: boolean } = {}) {
  return scopedEntry(root, file, true, !!options.allowTests);
}
export function candidateReadAllowed(root: string, file: string) {
  return scopedEntry(root, file, false);
}

export async function scanTree(root: string, limit = 7000, depth = 7, signal?: AbortSignal) {
  const out: string[] = [];
  let dirs = 0,
    partial = false,
    skipped = 0;
  const queue = [{ rel: '', level: 0 }];
  while (queue.length) {
    signal?.throwIfAborted();
    if (++dirs > 1650 || out.length >= limit) {
      partial = true;
      break;
    }
    const { rel, level } = queue.shift()!;
    if (level > depth) {
      partial = true;
      continue;
    }
    let children;
    try {
      children = await fs.readdir(await localPath(root, rel, 'dir'), { withFileTypes: true });
    } catch {
      partial = true;
      continue;
    }
    for (const f of children.sort((a, b) => a.name.localeCompare(b.name))) {
      if (out.length >= limit) {
        partial = true;
        break;
      }
      if (
        f.isSymbolicLink() ||
        ignored.has(f.name.toLowerCase()) ||
        flagged(f.name) ||
        (f.name.startsWith('.') && f.name !== '.nvmrc')
      ) {
        skipped++;
        continue;
      }
      const filename = rel ? rel + '/' + f.name : f.name;
      if (f.isFile()) out.push(filename);
      else if (f.isDirectory()) queue.push({ rel: filename, level: level + 1 });
    }
  }
  return { files: out, partial, skipped };
}
export async function repoFiles(root: string, limit = 7000, depth = 7) {
  return (await scanTree(root, limit, depth)).files;
}

export function safeEnv() {
  const env: NodeJS.ProcessEnv = {
    CI: 'true',
    NO_COLOR: '1',
    GIT_TERMINAL_PROMPT: '0',
    GIT_OPTIONAL_LOCKS: '0',
    COREPACK_ENABLE_DOWNLOAD_PROMPT: '0',
    COREPACK_ENABLE_NETWORK: '0',
    npm_config_update_notifier: 'false',
    npm_config_audit: 'false',
    npm_config_fund: 'false',
    npm_config_offline: 'true',
  };
  for (const key of [
    'SystemRoot',
    'WINDIR',
    'ComSpec',
    'PATHEXT',
    'TEMP',
    'TMP',
    'TMPDIR',
    'HOME',
    'USERPROFILE',
    'HOMEDRIVE',
    'HOMEPATH',
    'APPDATA',
    'LOCALAPPDATA',
    'ProgramFiles',
    'ProgramFiles(x86)',
    'SystemDrive',
    'LANG',
    'LC_ALL',
    'PNPM_HOME',
  ])
    if (process.env[key]) env[key] = process.env[key];
  env.PATH = (process.env.PATH || '')
    .split(path.delimiter)
    .filter((item) => path.isAbsolute(item) && !/(?:^|[\\/])node_modules(?:[\\/]|$)/i.test(item))
    .join(path.delimiter);
  return env;
}
function executable(name: string) {
  const win = process.platform === 'win32',
    filename = name + (win ? '.exe' : '');
  const list = [
    ...(name === 'node' && path.basename(process.execPath).toLowerCase() === filename
      ? [process.execPath]
      : []),
    ...(win
      ? [
          path.join(
            process.env.ProgramFiles || 'C:/Program Files',
            name === 'git' ? 'Git/cmd' : 'nodejs',
            filename,
          ),
        ]
      : ['/usr/bin/' + filename, '/usr/local/bin/' + filename]),
    ...(safeEnv().PATH || '')
      .split(path.delimiter)
      .filter((p) => path.isAbsolute(p))
      .map((p) => path.join(p, filename)),
  ];
  return list.find((p) => existsSync(p));
}
export const nodeExe = () => executable('node');
const stopping = new WeakMap<ChildProcess, Promise<void>>();
export function stopChild(c: ChildProcess): Promise<void> {
  const active = stopping.get(c);
  if (active) return active;
  if (!c.pid || c.exitCode !== null || c.signalCode !== null) return Promise.resolve();
  const pid = c.pid;
  const result = new Promise<void>((resolve) => {
    let settled = false,
      killTimer: NodeJS.Timeout | undefined,
      treeDone = process.platform !== 'win32',
      closed = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(killTimer);
      c.removeListener('close', onClose);
      resolve();
    };
    const onClose = () => {
      closed = true;
      if (treeDone) finish();
    };
    const force = () => {
      if (settled) return;
      try {
        if (process.platform === 'win32') c.kill('SIGKILL');
        else process.kill(-pid, 'SIGKILL');
      } catch {
        try {
          c.kill();
        } catch {}
      }
    };
    const timer = setTimeout(() => {
      force();
      finish();
    }, 8000);
    c.once('close', onClose);
    if (process.platform === 'win32') {
      const proc = spawn(
        path.join(process.env.SystemRoot || 'C:/Windows', 'System32', 'taskkill.exe'),
        ['/PID', String(pid), '/T', '/F'],
        { windowsHide: true, stdio: 'ignore', shell: false },
      );
      const done = (ok: boolean) => {
        treeDone = true;
        if (!ok && !closed) force();
        if (closed) finish();
      };
      proc.once('error', () => done(false));
      proc.once('close', (code) => done(code === 0));
    } else {
      try {
        process.kill(-pid, 'SIGTERM');
      } catch {
        force();
      }
      killTimer = setTimeout(force, 850);
    }
  });
  stopping.set(c, result);
  return result;
}
export interface ExecResult {
  output: string;
  code: number;
  ms: number;
  truncated: boolean;
  timeout: boolean;
}
export function runProcess(
  exe: string,
  args: string[],
  cwd: string,
  signal: AbortSignal,
  ms = 90000,
  cap = 64000,
  env = safeEnv(),
  separateStderr = false,
): Promise<ExecResult> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(Error('操作已取消'));
      return;
    }
    const start = Date.now();
    let timeout = false,
      truncated = false,
      settled = false;
    const c = spawn(exe, args, {
      cwd,
      env,
      shell: false,
      windowsHide: true,
      detached: process.platform !== 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '',
      stderr = '',
      stoppingChild = false;
    const finish = (code: number | null, error?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', stop);
      if (signal.aborted) reject(Error('操作已取消'));
      else if (error)
        reject(new InputError('无法启动 ' + path.basename(exe) + ' · ' + safeText(error.message, 160)));
      else
        resolve({
          code: code ?? -1,
          output: separateStderr && code !== 0 ? stderr : output,
          ms: Date.now() - start,
          truncated,
          timeout,
        });
    };
    const stop = () => {
      if (stoppingChild) return;
      stoppingChild = true;
      void stopChild(c).then(() => {
        if (!settled) {
          c.stdout.destroy();
          c.stderr.destroy();
          finish(null);
        }
      });
    };
    const timer = setTimeout(() => {
      timeout = true;
      stop();
    }, ms);
    signal.addEventListener('abort', stop, { once: true });
    for (const s of [c.stdout, c.stderr]) {
      s.setEncoding('utf8');
      s.on('data', (chunk) => {
        if (separateStderr && s === c.stderr) {
          stderr = (stderr + chunk).slice(-2000);
          return;
        }
        output += chunk;
        if (output.length > cap) {
          truncated = true;
          output = output.slice(-cap);
        }
      });
    }
    c.once('error', (err) => finish(null, err));
    c.once('close', (code) => {
      if (!stoppingChild) finish(code);
    });
  });
}
export async function gitChecked(
  root: string,
  args: string[],
  signal = AbortSignal.timeout(15000),
  cap = 480000,
) {
  const exe = executable('git');
  validate(exe, '本机未找到 Git。');
  const r = await runProcess(
    exe,
    [
      '-c',
      'core.fsmonitor=false',
      '-c',
      'core.quotePath=false',
      '--no-pager',
      '--no-optional-locks',
      '--literal-pathspecs',
      '-C',
      root,
      ...args,
    ],
    root,
    signal,
    12000,
    cap,
    safeEnv(),
    true,
  );
  validate(!r.timeout, '读取 Git 状态超时。');
  validate(!r.truncated, 'Git 输出超过本次读取上限，请缩小范围。');
  validate(r.code === 0, 'Git 操作未完成，请检查仓库和当前目录。');
  return r.output;
}
export async function git(root: string, args: string[], signal = AbortSignal.timeout(15000), cap = 480000) {
  return gitChecked(root, args, signal, cap).catch((e) => {
    if (signal.aborted && signal.reason?.name !== 'TimeoutError') throw e;
    return '';
  });
}

// Resolve the closest package manager policy and hash every ancestor manifest,
// lock, workspace file and runner setting. Config values never enter the report.
function parents(rel: string) {
  const parts = pathParts(rel);
  return Array.from({ length: parts.length + 1 }, (_, i) => parts.slice(0, parts.length - i).join('/') || '.');
}
async function policyInputs(root: string, rel: string) {
  const result = new Map<string, string>();
  for (const name of runnerFiles) {
    const qualified = rel === '.' ? name : rel + '/' + name;
    const file = subpath(root, qualified, true);
    let stat;
    try {
      stat = await fs.lstat(file);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') continue;
      throw e;
    }
    validate(
      stat.isFile() &&
        !stat.isSymbolicLink() &&
        path.relative(await fs.realpath(file), file) === '' &&
        stat.size <= 24 * 1024 * 1024,
      '包管理器配置无法完整核对。',
    );
    const bytes = await fs.readFile(file);
    result.set(name, name === 'package.json' ? bytes.toString('utf8') : hash(bytes));
  }
  return result;
}
function managerFrom(metadata: Map<string, string>) {
  const pkg = metadata.get('package.json');
  const declared = pkg ? String(object(JSON.parse(pkg)).packageManager || '').split('@')[0] : '';
  if (declared) return declared;
  if (metadata.has('pnpm-workspace.yaml') || metadata.has('pnpm-lock.yaml')) return 'pnpm';
  if (metadata.has('yarn.lock')) return 'yarn';
  if (metadata.has('bun.lock') || metadata.has('bun.lockb')) return 'bun';
  if (metadata.has('package-lock.json') || metadata.has('npm-shrinkwrap.json')) return 'npm';
  return '';
}
type PolicyCache = Map<string, Promise<Map<string, string>>>;
export async function discoverTarget(
  root: string,
  relative: string,
  cache: PolicyCache = new Map(),
): Promise<ProjectTarget> {
  const dir = await localPath(root, relative, 'dir');
  const rel = slash(path.relative(await fs.realpath(root), dir)) || '.';
  const entries = await Promise.all(
    parents(rel).map(async (folder) => {
      if (!cache.has(folder)) cache.set(folder, policyInputs(root, folder));
      return { folder, inputs: await cache.get(folder)! };
    }),
  );
  const own = entries[0]!.inputs;
  const manifest = own.get('package.json');
  validate(manifest && manifest.length < 1024 * 1024, '当前目录的包清单不可读。');
  const p = object(JSON.parse(manifest)),
    raw = object(p.scripts);
  const mgr = entries.map((e) => managerFrom(e.inputs)).find(Boolean) || 'npm';
  const signatures = entries.flatMap((e) =>
    [...e.inputs].map(([name, value]) => [e.folder, name, hash(value)]),
  );
  const signature = hash(JSON.stringify([rel, mgr, signatures]));
  const checks = Object.keys(raw)
    .filter((id) => Object.hasOwn(checkLabels, id) && typeof raw[id] === 'string' && String(raw[id]).trim())
    .map((id) => {
      const steps = ['pre' + id, id, 'post' + id].filter(
        (k) => typeof raw[k] === 'string' && String(raw[k]).trim(),
      );
      const command = steps
        .map((k) => (k === id ? safeText(raw[k], 950) : k + ' · ' + safeText(raw[k], 600)))
        .join(' → ');
      return { id, command, hash: hash(signature + ':' + id) };
    });
  const devServer = ['dev', 'start', 'preview', 'serve'].find(
    (n) => typeof raw[n] === 'string' && String(raw[n]).trim(),
  );
  const nearest = entries.find((e) => locks.some((file) => e.inputs.has(file)));
  const effectiveLocks = nearest
    ? locks
        .filter((file) => nearest.inputs.has(file))
        .map((name) => slash(path.relative(dir, path.resolve(root, nearest.folder, name))))
    : [];
  const installed = entries.some((e) => existsSync(path.resolve(root, e.folder, 'node_modules')));
  return {
    name: safeText(p.name || path.basename(dir), 90),
    path: rel,
    node: String(object(p.engines).node || ''),
    manager: mgr,
    locks: effectiveLocks,
    checks,
    signature,
    installed,
    devServer,
  };
}
export async function targets(root: string): Promise<ProjectTarget[]> {
  const cache: PolicyCache = new Map();
  const roots: string[] = [];
  const pending = [{ folder: '.', level: 0 }];
  let visits = 0;
  while (pending.length && roots.length < 64 && visits++ < 1250) {
    const { folder, level } = pending.shift()!;
    const abs = await localPath(root, folder, 'dir').catch(() => '');
    if (!abs) continue;
    const children = await fs.readdir(abs, { withFileTypes: true }).catch(() => []);
    if (children.some((e) => e.isFile() && e.name === 'package.json')) roots.push(folder);
    if (level >= 7) continue;
    for (const e of children) {
      if (
        !e.isDirectory() ||
        e.isSymbolicLink() ||
        ignored.has(e.name.toLowerCase()) ||
        e.name.startsWith('.') ||
        flagged(e.name)
      )
        continue;
      if (pending.length < 1500)
        pending.push({ folder: folder === '.' ? e.name : folder + '/' + e.name, level: level + 1 });
    }
  }
  const dirs: ProjectTarget[] = [];
  for (let i = 0; i < roots.length; i += 8) {
    const batch = await Promise.all(
      roots.slice(i, i + 8).map((rel) => discoverTarget(root, rel, cache).catch(() => undefined)),
    );
    for (const entry of batch) if (entry) dirs.push(entry);
  }
  return dirs;
}
export function pickTarget(list: ProjectTarget[], files: string[] = []) {
  if (!files.length) return list.find((p) => p.path === '.') || list[0];
  const score = new Map<ProjectTarget, number>();
  for (const name of files) {
    const file = slash(name).replace(/^\.\//, '');
    const match = list
      .filter((t) => t.path === '.' || file.startsWith(t.path + '/'))
      .sort((a, b) => b.path.length - a.path.length)[0];
    if (match) score.set(match, (score.get(match) || 0) + 1);
  }
  return [...score.keys()].sort((a, b) => score.get(b)! - score.get(a)! || b.path.length - a.path.length)[0];
}
export function scriptExec(target: ProjectTarget, script: string) {
  const node = nodeExe();
  validate(node, '需要安装 Node.js 20 或更高版本。');
  validate(['pnpm', 'npm', 'yarn', 'bun'].includes(target.manager), '暂不支持这个包管理器。');
  validate(
    (Object.hasOwn(checkLabels, script) && target.checks.some((c) => c.id === script)) ||
      (['dev', 'start', 'preview', 'serve'].includes(script) && target.devServer === script),
    '命令已变化，请重新选择。',
  );
  if (target.manager === 'bun') {
    const exe = executable('bun');
    validate(exe, '找不到 Bun。');
    return { exe, args: ['run', script] };
  }
  const dir = path.dirname(node),
    mod = target.manager;
  const suffix =
    mod === 'pnpm' ? 'pnpm/bin/pnpm.cjs' : mod === 'npm' ? 'npm/bin/npm-cli.js' : 'yarn/bin/yarn.js';
  const roots = [path.join(dir, 'node_modules'), path.join(dir, '../lib/node_modules')];
  if (process.platform === 'win32' && process.env.APPDATA)
    roots.push(path.join(process.env.APPDATA, 'npm', 'node_modules'));
  const cli = [
    ...roots.map((d) => path.join(d, suffix)),
    ...roots.map((d) => path.join(d, 'corepack/dist', mod + '.js')),
  ].find(existsSync);
  if (!cli) {
    const exe = executable(mod);
    if (exe) return { exe, args: ['run', script] };
  }
  validate(cli, '找不到 ' + mod + ' 的本机命令入口，请检查安装。');
  return { exe: node, args: [cli, 'run', script] };
}
export async function fingerprint(root: string, signal?: AbortSignal) {
  try {
    const { files, partial } = await scanTree(root, 5001, 15, signal);
    if (partial || files.length > 5000) return '';
    const digest = createHash('sha256');
    let bytes = 0;
    for (const name of files.sort()) {
      signal?.throwIfAborted();
      if (
        !/\.(?:[cm]?[jt]sx?|json[c5]?|vue|svelte|astro|ya?ml|lock|lockb|sql|py|go|java|kt|rs|css|scss|less|html?|xml|c|cpp|cs|prisma|toml|sh|ps1|cmd|bat)$/i.test(
          name,
        )
      )
        continue;
      const file = await localPath(root, name, 'file', 24 * 1024 * 1024);
      const size = (await fs.stat(file)).size;
      if ((bytes += size) > 56 * 1024 * 1024) return '';
      digest
        .update(name + '\0' + size + '\0')
        .update(await fs.readFile(file))
        .update('\0');
    }
    return digest.digest('hex');
  } catch (e) {
    if (signal?.aborted) throw e;
    return '';
  }
}
export function checkOutcome(r: ExecResult, script: string) {
  const lines = stripAnsi(r.output)
    .split(/\r?\n/)
    .filter((l) => !/^\s*>\s/.test(l));
  const raw = lines.join('\n');
  // Prefer test case totals; Vitest's “Test Files” may be green while all
  // actual tests are skipped, and Jest prints failed suites separately.
  const testLine =
    lines.findLast((l) => /^\s*(?:Tests\s|Tests:|[✓✔✖ℹ]?\s*tests?\s*:?)\s*\d+/i.test(l)) || '';
  const counts = lines.filter((l) => !/\b(?:files|suites|snapshots)\b/i.test(l));
  const overall =
    counts.findLast((l) =>
      /^\s*(?:\d+\s+(?:passed|failed|skipped)|=+\s+\d+ (?:passed|failed|skipped))\b/i.test(l),
    ) || '';
  const find = (label: string, fallback: number) => {
    const count = new RegExp('^(?:#|ℹ)\\s+' + label + '\\s+(\\d+)\\s*$', 'i');
    const value = lines
      .findLast((l) => count.test(l.trim()))
      ?.trim()
      .match(count)?.[1];
    const word = label === 'pass' ? 'passed' : label === 'fail' ? 'failed' : label;
    const marked = new RegExp('(\\d+)\\s+' + word + '\\b', 'i').exec(testLine || overall)?.[1];
    return Number(value ?? marked ?? fallback);
  };
  const passed = find('pass', -1),
    failed = find('fail', 0),
    skipped = find('skipped', 0),
    cancelled = find('cancelled', 0);
  const tests = find('tests', passed >= 0 ? passed + failed + skipped + cancelled : -1);
  const needsCounts = /(?:^|:)test(?:$|:)/i.test(script);
  const empty =
    tests === 0 ||
    passed === 0 ||
    /no tests? (?:found|detected|collected)|no test files|未找到测试|未发现测试/i.test(raw);
  const unknown = needsCounts && passed < 0;
  const valid = r.code === 0 && !r.timeout && !failed && !empty && !cancelled && !unknown;
  const summary = r.timeout
    ? '已超时'
    : r.code !== 0 || failed
      ? '执行失败'
      : cancelled
        ? '有用例被取消'
        : empty
          ? '没有通过的用例'
          : unknown
            ? '命令成功，用例数未知'
            : passed >= 0
              ? passed + ' 项通过' + (skipped ? '，跳过 ' + skipped + ' 项' : '')
              : '命令成功';
  return { valid, summary, passed, failed, tests, skipped, cancelled };
}

export async function doctor(root: string, target: ProjectTarget | undefined, report: Report) {
  const dir = target ? await localPath(root, target.path, 'dir') : root;
  const node = nodeExe(),
    version = node
      ? await runProcess(node, ['-v'], dir, AbortSignal.timeout(4000))
          .then((r) => r.output.trim())
          .catch(() => '')
      : '';
  const top = (await git(dir, ['rev-parse', '--show-toplevel'])).trim();
  const tracked = top ? await git(dir, ['ls-files', '--', 'package.json', 'src', 'tests']) : '';
  const expected = target?.node || '';
  const valid = !!version && (!expected || semver.satisfies(version, expected));
  const example = await fs.lstat(path.join(dir, '.env.example')).catch(() => undefined);
  const envExample =
    example?.isFile() && example.nlink === 1 && example.size <= 256000
      ? await fs.readFile(path.join(dir, '.env.example'), 'utf8')
      : '';
  const keys = [
    ...new Set([...envExample.matchAll(/^\s*(?:export\s+)?([A-Z][A-Z0-9_]+)\s*=/gm)].map((m) => m[1]!)),
  ].slice(0, 40);
  const dotenv = await fs.lstat(path.join(dir, '.env')).catch(() => undefined);
  const text =
    dotenv?.isFile() && dotenv.nlink === 1 && dotenv.size < 256000
      ? await fs.readFile(path.join(dir, '.env'), 'utf8')
      : '';
  const localKeys = new Set([...text.matchAll(/^\s*(?:export\s+)?([A-Za-z_]\w*)\s*=/gm)].map((m) => m[1]));
  const missing = keys.filter((k) => !localKeys.has(k) && !Object.hasOwn(process.env, k));
  const rows = [
    ['项目目录', target?.path || '.', target?.name || '未发现 Node 清单，可使用 Git 与文件工具'],
    [
      'Node.js',
      version || '未检测到',
      expected ? '项目声明 ' + expected + (valid ? ' · 匹配' : ' · 请核对') : '没有版本约束',
    ],
    [
      '依赖',
      target ? (target.installed ? '发现 node_modules' : '没有发现 node_modules') : '未检查',
      target?.locks.join('、') || '无当前包锁文件',
    ],
    ['可用检查', target?.checks.map((c) => c.id).join('、') || '无', target?.manager || '—'],
    [
      '环境变量',
      keys.length ? '核对 ' + keys.length + ' 个名称' : '无 .env.example',
      missing.length ? '缺少 ' + missing.join('、') : '未读出缺失项',
    ],
    [
      'Git 基线',
      top ? (tracked ? '已有跟踪文件' : '未找到已跟踪的项目文件') : '未找到仓库',
      top ? path.basename(top) : '使用文件指纹',
    ],
  ];
  const warnings = [
    (!valid || !semver.satisfies(version, '>=20')) && '请核对 Node 版本。',
    !!target && !target.installed && '依赖目录未找到，确认所属工作区后再安装。',
    missing.length > 0 && '请在本机配置缺失变量，不要将值粘贴到对话。',
    !!top && !tracked && '当前目录可能尚未纳入 Git，创建隔离工作树前请先检查基线。',
    !!target && target.locks.length > 1 && '发现多个锁文件，请确认包管理器。',
  ].filter(Boolean);
  report.status = warnings.length ? 'attention' : 'done';
  report.table = { headers: ['检查项', '当前情况', '说明'], rows };
  report.text = [
    '运行环境 · ' + os.platform() + ' ' + os.arch(),
    ...warnings,
    '只检查本机环境和变量名。依赖目录存在不表示所有版本均已满足。',
  ].join('\n');
}
const checks: [RegExp, Finding['severity'], string][] = [
  [/\bas\s+any\b|:\s*any\b/, 'warn', '类型被放宽，确认外部输入有校验。'],
  [
    /\b(?:readFileSync|writeFileSync|execSync|execFileSync)\s*\(/,
    'warn',
    '同步操作可能阻塞请求处理，确认不在高频路径。',
  ],
  [/\bdebugger\b|console\.(?:log|debug)\(/, 'info', '确认调试输出已移除或脱敏。'],
  [/\.forEach\(\s*async|\.map\(\s*async/, 'warn', '检查是否等待全部异步任务，以及并发上限。'],
  [/catch\s*(?:\([^)]*\))?\s*\{\s*\}/, 'warn', '异常处理为空，请确认失败能被定位。'],
  [/\.innerHTML\s*=|dangerouslySetInnerHTML/, 'warn', '核对页面内容来源和安全渲染方式。'],
  [/\b(?:TODO|FIXME)\b/, 'info', '核对未完成事项是否影响验收。'],
];
export function staticReview(diff: string) {
  const findings: Finding[] = [];
  let file = '',
    line = 0,
    inHunk = false;
  const push = (severity: Finding['severity'], reason: string) => {
    if (findings.length >= 90 && severity !== 'block') return;
    if (findings.length >= 90) {
      const index = findings.findLastIndex((v) => v.severity !== 'block');
      if (index < 0) return;
      findings.splice(index, 1);
    }
    findings.push({ severity, file, line, reason });
  };
  for (const row of diff.split(/\r?\n/)) {
    if (row.startsWith('diff --git ')) {
      file = '';
      inHunk = false;
      continue;
    }
    if (!inHunk && row.startsWith('+++ ')) {
      file = row.slice(4).split('\t')[0]!.replace(/^b\//, '');
      line = 1;
      if (restrictPath(file)) push('block', '受保护的配置或密钥文件，请单独核对。');
      continue;
    }
    const range = /^@@ .*?\+(\d+)/.exec(row);
    if (range) {
      line = Number(range[1]);
      inHunk = true;
      continue;
    }
    if (!file || !inHunk || row.startsWith('-')) continue;
    if (row.startsWith('+')) {
      const t = row.slice(1);
      if (likelySecret(t)) push('block', '疑似硬编码敏感值，请移出代码并核对范围。');
      for (const [re, severity, reason] of checks) if (re.test(t)) push(severity, reason);
    }
    if (row.startsWith('+') || row.startsWith(' ')) line++;
  }
  return findings;
}
export interface GitReview {
  diff: string;
  files: string[];
  untracked: string[];
  findings: Finding[];
  key: string;
  partial: boolean;
  notes: string[];
}
const gitDiffFlags = [
  '--no-ext-diff',
  '--no-textconv',
  '--no-color',
  '--no-renames',
  '--no-relative',
  '--src-prefix=a/',
  '--dst-prefix=b/',
];
const pathsOf = (text: string) => text.split('\0').filter(Boolean);
export async function reviewDiff(
  root: string,
  staged: boolean,
  signal = AbortSignal.timeout(20000),
): Promise<GitReview> {
  let diff = '';
  const notes: string[] = [],
    extra: Finding[] = [],
    untracked: string[] = [],
    files: string[] = [];
  let identity = '';
  try {
    const base = (await gitChecked(root, ['rev-parse', '--show-toplevel'], signal)).trim();
    identity = slash(await fs.realpath(root));
    const args = ['diff', ...(staged ? ['--cached'] : []), ...gitDiffFlags];
    const listed = pathsOf(
      await gitChecked(root, [...args, '--relative', '--name-only', '-z', '--', '.'], signal, 900000),
    );
    files.push(...listed);
    if (staged && path.relative(base, root) !== '') {
      const all = pathsOf(await gitChecked(base, [...args, '--name-only', '-z', '--', '.'], signal, 1000000));
      if (all.length !== listed.length)
        notes.push('暂存区还包含所选目录以外的文件，请在仓库根目录复核后再提交。');
    }
    if (!staged) {
      const raw = await gitChecked(
        root,
        ['ls-files', '--others', '--exclude-standard', '-z', '--', '.'],
        signal,
        1200000,
      );
      untracked.push(...pathsOf(raw));
      files.push(...untracked);
    }
    const blocked = files.filter((v) => !validRelative(v) || restrictPath(v));
    if (blocked.length) {
      notes.push('已排除 ' + blocked.length + ' 个受保护或无法安全解析的路径，不提供文件内容。');
      for (const file of blocked.slice(0, 24))
        extra.push({ severity: 'block', file: safeText(file, 220), reason: '受保护的路径，请单独核对。' });
    }
    const allowed = listed.filter((f) => validRelative(f) && !restrictPath(f));
    if (allowed.length > 180) notes.push('已跟踪文件超过 180 个，仅检查前 180 个。');
    const selected = allowed.slice(0, 180);
    const batches: string[][] = [];
    for (const file of selected) {
      if (!batches.length || batches.at(-1)!.join('').length + file.length > 12000) batches.push([]);
      batches.at(-1)!.push(file);
    }
    for (const group of batches) {
      const text = await gitChecked(
        root,
        [...args, '--relative', '--unified=3', '--', ...group],
        signal,
        960000,
      );
      if (diff.length + text.length > 960000) {
        notes.push('累计差异超过容量，只保留完整的已读取文件。');
        break;
      }
      if (/^(?:Binary files |GIT binary patch|.*mode 120000|.*mode 160000|Submodule )/m.test(text))
        notes.push('包含二进制文件、链接或子模块，请在开发工具中核对。');
      diff += text;
    }
    const newFiles = untracked.filter((v) => validRelative(v) && !restrictPath(v));
    let skipped = 0,
      scanned = 0;
    for (const file of newFiles.slice(0, 60)) {
      signal.throwIfAborted();
      try {
        const resolved = await localPath(root, file, 'file', 180000);
        const info = await fs.lstat(resolved);
        if (info.nlink > 1) {
          skipped++;
          continue;
        }
        const buf = await fs.readFile(resolved);
        if (
          buf.includes(0) ||
          !buf.length ||
          Buffer.from(buf.toString('utf8')).compare(buf) !== 0 ||
          diff.length + buf.length + 500 > 960000
        ) {
          skipped++;
          continue;
        }
        const patch = createTwoFilesPatch(
          '/dev/null',
          'b/' + file,
          '',
          buf.toString('utf8'),
          undefined,
          undefined,
          { context: 3, timeout: 300 },
        );
        if (!patch) {
          skipped++;
          continue;
        }
        diff += 'diff --git a/' + file + ' b/' + file + '\n' + patch;
        scanned++;
      } catch {
        skipped++;
      }
    }
    if (newFiles.length > 60 || skipped)
      notes.push('未跟踪文件中有 ' + (newFiles.length - scanned) + ' 个因大小、格式、链接或数量限制未比较。');
    if (!staged && files.length === 0) {
      const stagedOnly = await gitChecked(
        root,
        ['diff', '--cached', '--name-only', '-z', '--relative', '--', '.'],
        signal,
      );
      if (stagedOnly) notes.push('只有暂存区存在差异。请切换到「Git 暂存区」。');
    }
    if (staged) {
      const after = pathsOf(
        await gitChecked(root, [...args, '--relative', '--name-only', '-z', '--', '.'], signal, 900000),
      );
      if (JSON.stringify(after) !== JSON.stringify(listed)) notes.push('读取期间暂存区发生变化，请重新审查。');
    }
  } catch (error) {
    if (signal.aborted && signal.reason?.name !== 'TimeoutError') throw error;
    notes.push(error instanceof InputError ? error.message : '读取差异超时或失败，无法确认本次变化。');
  }
  const findings = [...extra, ...staticReview(diff)];
  if (findings.length >= 90) notes.push('审查提示较多，仅显示首批重点问题。');
  if (files.length && !diff) notes.push('没有可比较的文本内容，请核对仓库状态及文件类型。');
  const partial = notes.length > 0;
  const key = hash(JSON.stringify([identity, staged, files, diff, partial]));
  return { diff, files, untracked, findings, partial, notes: [...new Set(notes)], key };
}
export function publicDiff(diff: string) {
  return diff
    .split(/^diff --git /m)
    .filter((d) => d.trim())
    .flatMap((block) => {
      const headers = block.split('\n', 12);
      if (
        headers.some((l) => /^(--- |\+\+\+ )/.test(l) && restrictPath(l.slice(4).split('\t')[0]!)) ||
        restrictPath(headers[0]!) ||
        privateKey.test(block)
      )
        return [];
      const rows = block.split('\n').map((line) => {
        if (likelySecret(line)) return /^[ +-]/.test(line) ? line[0] + '[已隐藏敏感行]' : '[已隐藏敏感行]';
        const trimmed = safeText(line, 700);
        return trimmed === line.trim() ? line : trimmed;
      });
      return ['diff --git ' + rows.join('\n')];
    })
    .join('')
    .slice(0, 13000);
}
