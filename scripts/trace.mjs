#!/usr/bin/env node
// This command accepts text, never executes log contents or starts arbitrary processes.
import { parseArgs } from 'node:util';
import { createReadStream } from 'node:fs';
import { splitLog } from './core.mjs';
const { values } = parseArgs({
  options: {
    project: { type: 'string', short: 'p' },
    file: { type: 'string', short: 'f' },
    port: { type: 'string' },
    help: { type: 'boolean', short: 'h' },
    list: { type: 'boolean' },
  },
});
const port = Number(values.port || process.env.TRACEWAY_PORT || 18765);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('本机端口无效');
const addr = 'http://127.0.0.1:' + port;
async function send(path, body) {
  const res = await fetch(addr + '/api/' + path, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(12000),
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) throw Error(data.error || '上报失败');
  return data;
}
async function run() {
  if (values.help || (!values.file && !values.list && process.stdin.isTTY)) {
    console.log(
      'node trace.mjs --list\nnode trace.mjs --project <项目编号> --file build.log\npnpm build 2>&1 | node trace.mjs --project <项目编号>',
    );
    return;
  }
  const targets = await send('targets', {});
  if (values.list) {
    for (const p of targets.projects)
      console.log((p.id === targets.project ? '* ' : '  ') + p.id + '  ' + p.title);
    return;
  }
  const project = values.project || targets.project;
  if (!targets.projects.some((p) => p.id === project))
    throw Error('没有找到这个项目，请使用 --list 查看项目编号');
  const input = values.file ? createReadStream(values.file) : process.stdin;
  input.setEncoding('utf8');
  let tail = '';
  for await (const chunk of input) {
    if (!values.file) process.stdout.write(chunk);
    tail = (tail + chunk).slice(-80000);
  }
  const entries = splitLog(tail);
  if (!entries.length) {
    console.log('\nTraceway · 没有识别到错误块，未上传日志。');
    return;
  }
  const tickets = new Set();
  for (const entry of entries) {
    const item = await send('observe?project=' + encodeURIComponent(project), { ...entry, log: true });
    if (item.id) tickets.add(item.id);
  }
  console.log('\nTraceway · ' + entries.length + ' 次报错，归并到 ' + tickets.size + ' 个问题');
  for (const id of tickets) console.log(addr + '/#p=' + project + '&i=' + id);
}
run().catch((err) => {
  console.error('Traceway · ' + (err.message === 'fetch failed' ? '请先启动本机服务 ' + addr : err.message));
  process.exitCode = 1;
});
