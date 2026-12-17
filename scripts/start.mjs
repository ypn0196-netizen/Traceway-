#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { spawn } from 'node:child_process';
import { Traceway } from './core.mjs';
const { values } = parseArgs({
  options: {
    root: { type: 'string', short: 'r' },
    port: { type: 'string', short: 'p' },
    home: { type: 'string' },
    open: { type: 'boolean' },
    help: { type: 'boolean', short: 'h' },
  },
});
if (values.help) {
  console.log('寻迹 Traceway\nnode start.mjs [--root 源码目录] [--port 18765] [--home 数据目录] [--open]');
} else {
  const service = new Traceway({
    root: values.root,
    port: Number(values.port ?? process.env.TRACEWAY_PORT ?? 18765),
    home: values.home,
  });
  try {
    await service.start();
    const url = service.url + '/#p=' + service.defaultProject;
    console.log(
      '\n  Traceway  /  寻迹\n  ' + url + '\n  本地记录 ' + service.home + '\n  按 Ctrl+C 停止服务。\n',
    );
    if (values.open) {
      const [app, args] =
        process.platform === 'win32'
          ? ['rundll32.exe', ['url.dll,FileProtocolHandler', url]]
          : process.platform === 'darwin'
            ? ['open', [url]]
            : ['xdg-open', [url]];
      const child = spawn(app, args, { detached: true, stdio: 'ignore', windowsHide: true });
      child.on('error', () => console.warn('请在浏览器打开上方地址。'));
      child.unref();
    }
    const stop = async () => {
      await service.stop();
      process.exitCode = 0;
    };
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
  } catch (e) {
    console.error(
      e.code === 'EADDRINUSE'
        ? '该端口已被占用。如果寻迹已经启动，请打开 http://127.0.0.1:' +
            (values.port || process.env.TRACEWAY_PORT || '18765') +
            ' ，或使用 --port 指定其他端口。'
        : '启动失败 · ' + e.message,
    );
    process.exitCode = 1;
  }
}
