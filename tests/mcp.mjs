import { strict as assert } from 'node:assert';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Traceway } from '../dist/core.mjs';
const dir = await mkdtemp(join(tmpdir(), 'traceway-mcp-'));
const home = join(dir, 'data'),
  root = join(dir, 'store');
await mkdir(root);
await writeFile(join(root, 'cart.ts'), "export function checkout(){return 'ok';}");
const server = await new Traceway({ port: 0, home, root }).start();
const clients = [];
async function mcp(write = false) {
  const child = spawn(
    process.execPath,
    [
      resolve('dist/mcp.mjs'),
      '--port',
      String(server.port),
      '--project',
      server.defaultProject,
      ...(write ? ['--collaborate'] : []),
    ],
    { stdio: ['pipe', 'pipe', 'pipe'], cwd: dir, windowsHide: true },
  );
  clients.push(child);
  const pending = new Map();
  let id = 1;
  child.stderr.on('data', (buf) => console.log('MCP diagnostics', buf.toString().slice(0, 260)));
  const input = createInterface({ input: child.stdout });
  input.on('line', (row) => {
    const response = JSON.parse(row);
    pending.get(response.id)?.(response);
    pending.delete(response.id);
  });
  function send(method, params, notification = false) {
    const key = notification ? undefined : id++;
    if (notification) {
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n');
      return;
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error('MCP timeout ' + method)), 8000);
      pending.set(key, (data) => {
        clearTimeout(timer);
        resolve(data);
      });
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: key, method, params }) + '\n');
    });
  }
  const init = await send('initialize', {
    protocolVersion: '2025-11-25',
    capabilities: {},
    clientInfo: { name: 'Traceway smoke', version: '1' },
  });
  assert.equal(init.result.protocolVersion, '2025-11-25');
  send('notifications/initialized', {}, true);
  const tools = (await send('tools/list', {})).result.tools;
  assert.equal(tools.length, write ? 13 : 9);
  assert.ok(tools.every((t) => !t.inputSchema.properties.project));
  return {
    raw: send,
    call: async (name, args) => {
      const response = await send('tools/call', { name: 'traceway_' + name, arguments: args });
      if (response.error) throw Error(response.error.message);
      if (response.result.isError) throw Error(response.result.content[0].text);
      return response.result.content[0].text;
    },
  };
}
try {
  const project = server.defaultProject;
  const book = await server.book(project);
  const ticket = book.observe(
    { kind: 'exception', message: 'TypeError: checkout', frames: [{ file: 'cart.ts', line: 1 }] },
    'cli',
  ).id;
  const team = server.teams.get(project);
  const input = { strategy: 'team', goal: '检查 checkout 并修复异常', tickets: [ticket] };
  const packet = await team.preview(input);
  const work = await team.create({ mode: 'external', input, digest: packet.digest });
  const read = await mcp();
  const data = JSON.parse(await read.call('list', {}));
  assert.equal(data.projects.length, 1);
  assert.equal(data.selected, project);
  assert.match(await read.call('inspect', { ticket }), /cart.ts/);
  assert.match(await read.call('source', { file: 'cart.ts', line: 1 }), /function checkout/);
  assert.match(await read.call('context', { goal: 'checkout', tickets: [ticket] }), /TypeError: checkout/);
  assert.match(await read.call('architecture', { file: 'cart.ts' }), /cart.ts/);
  await assert.rejects(read.call('claim', { task: work.id, role: 'impact', owner: 'read' }), /unavailable/);
  await assert.rejects(read.call('list', { project: 'playground' }), /Invalid tool arguments/);
  const [a, b] = await Promise.all([mcp(true), mcp(true)]);
  async function claim(client, role, owner) {
    return JSON.parse(await client.call('claim', { task: work.id, role, owner }));
  }
  async function finish(client, result, summary) {
    return JSON.parse(
      await client.call('report', {
        task: work.id,
        role: result.role,
        runId: result.runId,
        outcome: 'done',
        summary,
      }),
    );
  }
  const [x, y] = await Promise.all([claim(a, 'diagnose', 'a'), claim(b, 'impact', 'b')]);
  await a.call('report', {
    task: work.id,
    role: x.role,
    runId: x.runId,
    outcome: 'message',
    to: 'impact',
    summary: 'check currency mapping',
  });
  const shared = JSON.parse(await b.call('tasks', { task: work.id }));
  assert.ok(
    shared.history.some(
      (m) => m.kind === 'message' && m.recipient === 'impact' && m.text === 'check currency mapping',
    ),
  );
  assert.equal(shared.jobs.filter((j) => j.status === 'running').length, 2);
  await assert.rejects(claim(b, 'diagnose', 'second'), /被领取/);
  assert.deepEqual((await finish(a, x, 'confirmed reproduction')).ready, []);
  const gate = await finish(b, y, 'limited to the checkout page');
  assert.deepEqual(gate.ready, ['implement']);
  const z = await claim(a, 'implement', 'c');
  assert.match(z.prompt, /confirmed reproduction/);
  assert.match(z.prompt, /limited to the checkout page/);
  await finish(a, z, 'implementation result');
  const [r, s] = await Promise.all([claim(a, 'review', 'd'), claim(b, 'test', 'e')]);
  assert.match(r.prompt, /implementation result/);
  assert.match(s.prompt, /implementation result/);
  await finish(a, r, 'reviewed');
  await finish(b, s, 'retested');
  const received = JSON.parse(await read.call('tasks', { task: work.id }));
  assert.equal(received.state, 'review');
  assert.equal(book.detail(ticket).state, 'checking');
  console.log(
    'PASS MCP stdio, one read-only client + two collaborators, project scoping, duplicate claims, handoffs and verification gating',
  );
} finally {
  for (const child of clients)
    if (child.exitCode === null) {
      const stopped = once(child, 'exit');
      child.stdin.end();
      await stopped;
    }
  await server.stop();
  await rm(dir, { recursive: true, force: true, maxRetries: 3 });
}
