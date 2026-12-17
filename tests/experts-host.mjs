// Exercises the real installed Cordis, session controller, tool guards and
// request pipeline in a fresh, noninteractive profile with a local model.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { access, cp, readFile, mkdir, mkdtemp, writeFile, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
const app = process.env.TRACEWAY_DSH_APP || 'D:/Program Files/DeepSeek Harness';
const exe = join(app, 'DeepSeek Harness.exe');
const cli = [
  '--expose-internals',
  join(app, 'resources/app.asar/dsh/node_modules/@deepseek-ai/dsh-desktop-host/lib/cli.js'),
];
await access(exe);
const temp = await mkdtemp(join(tmpdir(), 'tw-host-verification-'));
const home = join(temp, 'dsh'),
  workspace = join(temp, 'fixture'),
  report = join(temp, 'report.json');
const env = { ELECTRON_RUN_AS_NODE: '1', DSH_HOME: home, TRACEWAY_HOME: join(temp, 'traceway') };
for (const k of [
  'PATH',
  'Path',
  'PATHEXT',
  'SystemRoot',
  'SYSTEMROOT',
  'COMSPEC',
  'ComSpec',
  'LOCALAPPDATA',
  'APPDATA',
  'USERPROFILE',
  'USERNAME',
  'TEMP',
  'TMP',
  'HOMEDRIVE',
  'HOMEPATH',
  'OS',
  'windir',
  'PROCESSOR_ARCHITECTURE',
])
  if (process.env[k]) env[k] = process.env[k];
const opts = { cwd: temp, windowsHide: true, encoding: 'utf8', env, timeout: 45000 };
const run = (...args) => execFileSync(exe, [...cli, ...args], opts);
let child;
const log = [];
try {
  await mkdir(workspace);
  await writeFile(join(workspace, 'example.ts'), 'export const number = 41;\n');
  await writeFile(join(workspace, 'source.md'), 'Approved sample facts');
  const version = run('--version').trim();
  run('web', '--help');
  const profile = join(home, 'profiles/web'),
    modules = join(profile, 'node_modules'),
    fixture = join(modules, 'tw-check');
  await mkdir(fixture, { recursive: true });
  const content = join(modules, 'dsh-plugin-traceway');
  if (process.argv.includes('--package')) {
    const packed = resolve(process.argv[process.argv.indexOf('--package') + 1]);
    await mkdir(content);
    execFileSync('tar', ['-xf', packed, '-C', content, '--strip-components', '1'], { windowsHide: true });
  } else await cp(resolve('dist'), content, { recursive: true });
  await writeFile(
    join(fixture, 'package.json'),
    JSON.stringify({ type: 'module', name: 'tw-check', main: 'index.js', version: '1.0.0' }),
  );
  const code = await readFile(
    fileURLToPath(new URL('fixtures/expert-host-adapter.mjs', import.meta.url)),
    'utf8',
  );
  await writeFile(
    join(fixture, 'index.js'),
    'const projectRoot=' + JSON.stringify(workspace) + ',reportPath=' + JSON.stringify(report) + ';\n' + code,
  );
  const yml = [
    '- id: agent-default-model',
    '  config:',
    '    provider: tw-offline',
    '    model: local-a',
    ...['llm-deepseek', 'llm-deepseek-account', 'llm-pi-ai', 'session-title-llm'].flatMap((id) => [
      '- id: ' + id,
      '  disabled: true',
    ]),
    '- insert:',
    '    - id: tw-check',
    '      name: tw-check',
    '',
  ].join('\n');
  await writeFile(join(profile, 'cordis.patch.yml'), yml);
  const config = run('web', '--dump-config');
  assert.match(config, /provider: tw-offline/);
  child = spawn(exe, [...cli, 'web', '--no-open', '--port', '0'], {
    env,
    cwd: temp,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  for (const stream of [child.stdout, child.stderr])
    stream.on('data', (b) => {
      for (const l of String(b).split(/\r?\n/))
        if (/tw-check|error|warning|Traceway|failed/i.test(l) && !/cookie|auth|token|login/i.test(l))
          log.push(l.replace(/https?:\S+/g, '[local]').slice(0, 270));
    });
  let result;
  for (let i = 0; i < 320 && child.exitCode === null; i++) {
    try {
      result = JSON.parse(await readFile(report, 'utf8'));
      if (result.finished) break;
    } catch {}
    await delay(250);
  }
  console.log('DSH', version, JSON.stringify(result, null, 2));
  assert.ok(result?.finished);
  assert.ok(!result.error, result?.error);
  assert.equal(result.writing?.status, 'done');
  assert.equal(result.development?.status, 'done');
  assert.equal(result.writing?.sessions, 5);
  assert.equal(result.development?.sessions, 5);
  assert.ok(result.modelA && result.modelB && result.defaultUnchanged);
  assert.ok(result.concurrent >= 2);
  assert.ok(result.editorDenied && result.developerWrote && result.finalHasHandoff);
  assert.equal(
    result.usage.reduce((n, row) => n + row.calls, 0),
    12,
    'usage should include the isolated developers',
  );
  assert.equal(await readFile(join(workspace, 'example.ts'), 'utf8'), 'export const number = 41;\n');
  await assert.rejects(access(join(workspace, 'prohibited.txt')));
  console.log(
    'PASS two real DSH workflows, isolated code changes, model routing, parallelism and read-only review. All completions were deterministic and local.',
  );
} catch (e) {
  console.error('DSH test diagnostics', log.slice(-18));
  throw e;
} finally {
  if (child && child.exitCode === null) {
    const done = once(child, 'exit');
    child.kill();
    await done;
  }
  await rm(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
