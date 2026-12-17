// The first profile is created by dsh-host.mjs, using only its own disposable DSH_HOME.
// Start an independent 'traceway' profile and assert that DSH exposes the same native history.
// Also use a fresh TRACEWAY_HOME so that the app cannot pass by showing locally cached conversations.
import { strict as assert } from 'node:assert';
import { execFileSync, spawn } from 'node:child_process';
import { readFile, mkdir, writeFile, access } from 'node:fs/promises';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
const root = resolve('.run'),
  dir = resolve(process.argv[2] || '.run/missing');
const rel = relative(root, dir);
assert.ok(
  !isAbsolute(rel) && /^dsh-preview-[a-zA-Z0-9_-]+$/.test(rel),
  'Use a disposable --docs fixture under .run only',
);
const home = join(dir, 'profile');
const original = join(home, 'profiles', 'web', 'package.json');
const originalPkg = await readFile(original, 'utf8');
await access(join(home, 'profiles/web/node_modules/traceway-fixture-adapter/index.js'));
const app = process.env.TRACEWAY_DSH_APP || 'D:/Program Files/DeepSeek Harness';
const exe = join(app, 'DeepSeek Harness.exe');
const cli = join(app, 'resources/app.asar/dsh/node_modules/@deepseek-ai/dsh-desktop-host/lib/cli.js');
const env = { DSH_HOME: home, TRACEWAY_HOME: join(dir, 'independent-data'), TRACEWAY_DSH_APP: app };
for (const key of [
  'PATH',
  'Path',
  'PATHEXT',
  'SystemRoot',
  'SYSTEMROOT',
  'COMSPEC',
  'ComSpec',
  'APPDATA',
  'LOCALAPPDATA',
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
  if (process.env[key]) env[key] = process.env[key];
const runSetup = () =>
  execFileSync(process.execPath, [resolve('dist/dsh.mjs'), '--setup-only'], {
    cwd: dir,
    env,
    encoding: 'utf8',
    windowsHide: true,
    timeout: 90000,
  });
runSetup();
runSetup();
assert.equal(await readFile(original, 'utf8'), originalPkg);
const own = join(home, 'profiles/traceway');
const manifest = JSON.parse(await readFile(join(own, 'package.json'), 'utf8'));
assert.equal(manifest.dsh.profile.bundles.filter((n) => n === 'dsh-plugin-traceway').length, 1);
const probe = createServer();
await new Promise((r) => probe.listen(0, '127.0.0.1', r));
const port = probe.address().port;
await new Promise((r) => probe.close(r));
await writeFile(
  join(own, 'cordis.patch.yml'),
  '- id: traceway\n  config:\n    port: ' +
    port +
    '\n- id: session-title-llm\n  disabled: true\n- id: llm-deepseek\n  disabled: true\n- id: llm-deepseek-account\n  disabled: true\n- id: llm-pi-ai\n  disabled: true\n',
);
await mkdir(env.TRACEWAY_HOME, { recursive: true });
const child = spawn(exe, ['--expose-internals', cli, '--profile', 'traceway', '--port', '0', '--no-open'], {
  env: { ...env, ELECTRON_RUN_AS_NODE: '1' },
  cwd: dir,
  windowsHide: true,
  stdio: ['ignore', 'ignore', 'ignore'],
});
const api = async (p) => {
  const r = await fetch('http://127.0.0.1:' + port + '/api/' + p, { signal: AbortSignal.timeout(6000) });
  const v = await r.json();
  assert.ok(r.ok, v.error);
  return v;
};
try {
  let found;
  for (let n = 0; n < 85 && child.exitCode === null; n++) {
    try {
      found = (await api('dsh/catalog')).items.find((w) => w.title === '示例商城');
      if (found) break;
    } catch {}
    await delay(200);
  }
  assert.ok(found, 'Could not discover original Web workspace in the custom Traceway profile');
  const board = await api('board?project=' + found.project);
  assert.equal(board.entries.length, 0, 'no previous Traceway local state');
  const directory = await api('dsh/catalog?project=' + found.project);
  const thread = directory.sessions.find((t) => t.title === '付款问题跟进');
  assert.ok(thread, 'The original chat was not present');
  const messages = await api('dsh/messages?project=' + found.project + '&session=' + thread.session);
  assert.ok(messages.turns.some((t) => t.body.includes('保留用户原有表单')));
  assert.ok(messages.turns.some((t) => t.who === 'assistant'));
  assert.equal(await readFile(original, 'utf8'), originalPkg);
  console.log(
    'PASS same DSH_HOME, separate plugin profiles, fresh Traceway data, reused real project and ' +
      messages.turns.length +
      ' public messages via DSH, Web profile unchanged.',
  );
} finally {
  if (child.exitCode === null) {
    const done = once(child, 'exit');
    child.kill();
    await done;
  }
}
