#!/usr/bin/env node
// Windows convenience launcher. Uses DSH's own profile and plugin commands, preserving web/desktop.
import { parseArgs } from 'node:util';
import { spawn, execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createConnection } from 'node:net';

const { values } = parseArgs({
  options: { 'setup-only': { type: 'boolean' }, 'no-open': { type: 'boolean' }, help: { type: 'boolean' } },
});
const here = dirname(fileURLToPath(import.meta.url));
const profile = 'traceway';
const dshHome = resolve(process.env.DSH_HOME || join(homedir(), '.dsh'));
const target = join(dshHome, 'profiles', profile);
const stamp = join(target, '.traceway-launcher.json');
const home = await readFile(join(here, 'package.json'), 'utf8').then(JSON.parse);
const archiveName = 'dsh-plugin-traceway-' + home.version + '.tgz';
const app = [
  process.env.TRACEWAY_DSH_APP,
  'D:/Program Files/DeepSeek Harness',
  'C:/Program Files/DeepSeek Harness',
  join(process.env.LOCALAPPDATA || homedir(), 'Programs', 'DeepSeek Harness'),
].find((dir) => dir && existsSync(join(dir, 'DeepSeek Harness.exe')));
async function occupied() {
  return new Promise((resolve) => {
    const socket = createConnection({ host: '127.0.0.1', port: 18765 });
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('error', () => resolve(false));
  });
}
async function launch() {
  if (values.help) {
    console.log(
      'node dsh.mjs [--setup-only] [--no-open]\n仅针对 Windows 上安装的 DSH Desktop。第一次执行将创建独立的 traceway 配置并安装本地插件。',
    );
    return;
  }
  if (!app || process.platform !== 'win32')
    throw Error('没有找到 Windows 版 DeepSeek Harness。请设置 TRACEWAY_DSH_APP，或使用本地插件包手动安装。');
  if (!values['setup-only'] && (await occupied()))
    throw Error('18765 端口正在使用。请先关闭已运行的独立版或 DSH 版，再重试。');
  const exe = join(app, 'DeepSeek Harness.exe');
  const cli = join(app, 'resources/app.asar/dsh/node_modules/@deepseek-ai/dsh-desktop-host/lib/cli.js');
  const args = ['--expose-internals', cli];
  const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1', DSH_HOME: dshHome };
  const call = (...extra) =>
    execFileSync(exe, [...args, ...extra], {
      env,
      cwd: here,
      stdio: ['ignore', 'pipe', 'pipe'],
      encoding: 'utf8',
      windowsHide: true,
      timeout: 90000,
    });
  const pkg = [join(here, archiveName), resolve(here, '../release', archiveName)].find(existsSync);
  if (!pkg) throw Error('未找到同版本的插件压缩包，请使用完整发行版，或在源码目录执行 pnpm release。');
  const fingerprint = createHash('sha256')
    .update(await readFile(pkg))
    .digest('hex');
  if (!existsSync(target)) {
    console.log('正在创建独立 DSH 配置 ' + profile + ' …');
    call('--profile', profile, '--from-default-profile', 'web', '--dump-config');
    await writeFile(stamp, JSON.stringify({ owner: 'traceway', installed: '' }));
  }
  if (!existsSync(stamp)) throw Error('已存在同名的 DSH 配置，未改动。请在现有配置中手动安装插件包。');
  const info = JSON.parse(await readFile(stamp, 'utf8'));
  if (info.owner !== 'traceway') throw Error('无法确认配置来源，已保留现有文件。');
  if (
    info.installed !== fingerprint ||
    !existsSync(join(target, 'node_modules/dsh-plugin-traceway/package.json'))
  ) {
    const cache = join(target, 'local-bundles');
    await mkdir(cache, { recursive: true });
    const local = join(cache, 'dsh-plugin-traceway-' + home.version + '-' + fingerprint.slice(0, 10) + '.tgz');
    await copyFile(pkg, local);
    console.log('正在离线加载寻迹插件 …');
    call('plugin', '--profile', profile, 'add', '--offline', '--ignore-scripts', local);
    const config = call('--profile', profile, '--dump-config');
    if (!config.includes('name: dsh-plugin-traceway')) throw Error('宿主未加载寻迹插件，请检查 DSH 版本。');
    await writeFile(
      stamp,
      JSON.stringify({ owner: 'traceway', installed: fingerprint, version: home.version }),
    );
  }
  console.log('寻迹已接入独立 DSH 配置。原 web 和 desktop 配置保持不变。');
  if (values['setup-only']) return;
  console.log('在 DSH 输入区点「寻迹 · 引用」选择项目资料，或点旁边的 ↗ 打开原会话工作台。');
  console.log('寻迹地址 http://127.0.0.1:18765/ 。按 Ctrl+C 退出。');
  const child = spawn(
    exe,
    [...args, '--profile', profile, '--port', '0', ...(values['no-open'] ? ['--no-open'] : [])],
    { cwd: here, env, stdio: 'inherit', windowsHide: true },
  );
  const close = () => {
    if (child.exitCode === null) child.kill();
  };
  process.once('SIGINT', close);
  process.once('SIGTERM', close);
  child.on('error', (e) => {
    console.error(e.message);
    process.exitCode = 1;
  });
  child.once('exit', (code) => {
    process.exitCode = code ?? 0;
  });
}
launch().catch((err) => {
  console.error(
    'DSH 启动失败 · ' +
      (err.status !== undefined ? '本机 DSH 命令执行失败，请确认安装版本支持自定义 Web 配置。' : err.message),
  );
  process.exitCode = 1;
});
