import assert from 'node:assert/strict';
import { unzipSync } from 'fflate';
import { resolve, join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawn, execFileSync, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
const execute = promisify(execFile);
const repo = fileURLToPath(new URL('../', import.meta.url));
const { version } = JSON.parse(await readFile(join(repo, 'package.json')));
const output = join(repo, 'release');
const temp = await mkdtemp(join(tmpdir(), 'Traceway 发行测试-'));
const cli = process.execPath;
const noop = () => {};
let child;
async function unpack(zip, dir) {
  const archive = unzipSync(await readFile(zip));
  const files = Object.keys(archive);
  for (const name of files) {
    assert.ok(!name.includes('node_modules/') && !name.includes('/.run/'));
    const destination = resolve(dir, name);
    assert.ok(destination.startsWith(resolve(dir) + (process.platform === 'win32' ? '\\' : '/')));
    await mkdir(dirname(destination), { recursive: true });
    await writeFile(destination, archive[name]);
  }
  return files;
}
async function launch(root, home) {
  const child = spawn(cli, [join(root, 'start.mjs'), '--port', '0', '--home', home], {
    cwd: temp,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  const url = await new Promise((yes, no) => {
    const timer = setTimeout(() => {
      child.kill();
      no(Error('Portable CLI did not start'));
    }, 20000);
    child.stdout.on('data', (chunk) => {
      const found = String(chunk).match(/http:\/\/127\.0\.0\.1:\d+/);
      if (found) {
        clearTimeout(timer);
        yes(found[0]);
      }
    });
    child.stderr.on('data', (chunk) => process.stderr.write(chunk));
    child.once('exit', (code) => {
      clearTimeout(timer);
      no(Error('Unexpected CLI exit ' + code));
    });
  });
  return { child, url };
}
async function stop(current) {
  if (!current || current.exitCode !== null || current.killed) return;
  const done = once(current, 'exit');
  current.kill('SIGTERM');
  await done.catch(noop);
}
try {
  const checks = (await readFile(join(output, 'SHA256SUMS.txt'), 'utf8')).trim().split('\n');
  assert.equal(checks.length, 4);
  for (const check of checks) {
    const [hash, name] = check.split('  ');
    assert.equal(
      createHash('sha256')
        .update(await readFile(join(output, name)))
        .digest('hex'),
      hash,
    );
  }
  const files = await unpack(join(output, 'Traceway-' + version + '.zip'), temp);
  for (const expected of [
    '启动寻迹.cmd',
    '启动寻迹-DSH版.cmd',
    'dsh.mjs',
    'mcp.mjs',
    'showcase.mjs',
    'dsh-plugin-traceway-' + version + '.tgz',
    'docs/样例-离线评审.html',
    'ui/app.js',
    'ui/app.css',
    'playground/server/payment.mjs',
    'extension/manifest.json',
    'start.mjs',
    'trace.mjs',
  ])
    assert.ok(files.includes('Traceway/' + expected), expected);
  const srcFiles = await unpack(join(output, 'Traceway-source-' + version + '.zip'), join(temp, 'source'));
  assert.ok(
    srcFiles.includes('traceway/pnpm-lock.yaml') && srcFiles.includes('traceway/src/server/service.ts'),
  );
  assert.ok(!srcFiles.some((f) => f.startsWith('traceway/dist/') || f.startsWith('traceway/release/')));
  const ext = await unpack(join(output, 'traceway-extension-' + version + '.zip'), join(temp, 'ext'));
  assert.ok(ext.includes('manifest.json') && ext.includes('icons/128.png'));
  const root = join(temp, 'Traceway');
  assert.deepEqual(
    await readFile(join(root, 'dsh-plugin-traceway-' + version + '.tgz')),
    await readFile(join(output, 'dsh-plugin-traceway-' + version + '.tgz')),
  );
  const home = join(temp, 'data');
  const instance = await launch(root, home);
  child = instance.child;
  const url = instance.url;
  const board = await (await fetch(url + '/api/board')).json();
  assert.equal(board.entries.length, 6);
  assert.ok((await (await fetch(url + '/')).text()).includes('/app.js'));
  for (const asset of ['/app.js', '/app.css', '/mark.svg'])
    assert.equal((await fetch(url + asset)).status, 200);
  const port = new URL(url).port;
  const diagnostic = join(temp, '构建日志.txt');
  await writeFile(
    diagnostic,
    'app.ts(4,3): error TS2322: Type string is not assignable\nError: smoke-check\n    at main (app.ts:5:4)',
  );
  const result = await execute(
    cli,
    [join(root, 'trace.mjs'), '--port', port, '--project', 'playground', '--file', diagnostic],
    { cwd: temp, windowsHide: true },
  );
  assert.match(result.stdout, /2 次报错/);
  const after = await (await fetch(url + '/api/board')).json();
  assert.equal(after.entries.length, 8);
  assert.equal(after.entries.filter((e) => e.kind === 'build').length, 1);
  await stop(child);
  child = null;
  const unpacked = join(temp, 'plugin');
  await mkdir(unpacked);
  execFileSync('tar', ['-xf', join(output, 'dsh-plugin-traceway-' + version + '.tgz'), '-C', unpacked], {
    windowsHide: true,
  });
  const pkgDir = join(unpacked, 'package');
  const pkg = JSON.parse(await readFile(join(pkgDir, 'package.json'), 'utf8'));
  assert.equal(pkg.name, 'dsh-plugin-traceway');
  assert.equal(pkg.version, version);
  assert.deepEqual(pkg.dependencies ?? {}, {});
  assert.equal(pkg.dsh.manifestVersion, 1);
  const bundle = await import(pathToFileURL(join(pkgDir, pkg.main)).href);
  const methods = new Map();
  let dispose;
  const host = {
    inject(keys, mount) {
      if (keys[0] === 'webServer') return;
      assert.deepEqual(keys, ['tools']);
      mount({
        tools: {
          register(t) {
            methods.set(t.name, t);
            return () => methods.delete(t.name);
          },
        },
      });
    },
    effect(mount) {
      dispose = mount();
    },
  };
  const embedded = bundle.apply(host, { port: 0, home: join(temp, 'plugin-data') });
  try {
    assert.equal(methods.size, 15);
    assert.match(await methods.get('traceway_chat').execute({ section: 'progress' }), /DSH 原生聊天/);
    const list = JSON.parse(await methods.get('traceway_list').execute({}));
    assert.equal(list.count, 6);
    assert.match(await methods.get('traceway_inspect').execute({ ticket: list.entries[0].id }), /12850/);
    assert.equal((await fetch(embedded.url + '/app.js')).status, 200);
    assert.equal((await fetch(embedded.url + '/api/board').then((r) => r.json())).dsh, true);
  } finally {
    dispose();
    await new Promise((resolve) => setImmediate(resolve));
    await embedded.stop();
  }
  assert.equal(methods.size, 0);
  console.log(
    'PASS four checksums, independent ZIP, Node CLI, log import, extension, standalone plugin tools + lifecycle',
  );
} finally {
  await stop(child);
  await rm(temp, { recursive: true, force: true, maxRetries: 3 });
}
