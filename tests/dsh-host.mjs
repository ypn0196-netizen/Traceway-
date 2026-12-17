// Optional Windows integration. Uses the installed DSH Web host with a new disposable profile,
// our packaged plugin, a deterministic local model adapter, and a disposable example project.
// Does not use the account, prompts or workspaces of an existing DSH profile.
import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtemp, mkdir, readFile, writeFile, access } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { chromium } from 'playwright-core';

const app = process.env.TRACEWAY_DSH_APP || 'D:/Program Files/DeepSeek Harness';
const exe = join(app, 'DeepSeek Harness.exe');
const cli = join(app, 'resources/app.asar/dsh/node_modules/@deepseek-ai/dsh-desktop-host/lib/cli.js');
await access(exe);
const docs = process.argv.includes('--docs');
const desktopFixture = process.argv.includes('--desktop-ui');
const chatFixture = process.argv.includes('--chat');
if (docs) await mkdir('.run', { recursive: true });
const dir = await mkdtemp(docs ? resolve('.run/dsh-preview-') : join(tmpdir(), 'traceway-dsh-host-'));
const home = join(dir, 'profile'),
  workspace = join(dir, 'test-project');
const env = { DSH_HOME: home, TRACEWAY_HOME: join(dir, 'data'), ELECTRON_RUN_AS_NODE: '1' };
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
const base = ['--expose-internals', cli];
const opts = { windowsHide: true, env, cwd: dir, encoding: 'utf8', timeout: 30000 };
const { version } = JSON.parse(await readFile(resolve('package.json'), 'utf8'));
const pkg = resolve('release/dsh-plugin-traceway-' + version + (desktopFixture ? '-desktop.2' : '') + '.tgz');
await access(pkg);
await mkdir(workspace);
await writeFile(join(workspace, 'Checkout.ts'), 'export function submitOrder(){ return 123; }\n');
if (chatFixture) {
  await writeFile(
    join(workspace, 'package.json'),
    JSON.stringify({ name: 'example-checkout', scripts: { test: 'node --test checkout.test.mjs' } }),
  );
  await writeFile(
    join(workspace, 'checkout.test.mjs'),
    "import {test} from 'node:test';import assert from 'node:assert/strict';test('amount',()=>assert.equal(12850,12850));",
  );
}
await writeFile(
  join(workspace, 'traceway.json'),
  JSON.stringify({
    agentRules: [
      { id: 'arch', title: 'Architecture only', body: 'TRACEWAY_ARCH_ONLY_RULE', roles: ['impact'] },
      { id: 'general', title: 'General', body: 'TRACEWAY_GENERAL_RULE' },
    ],
  }),
);
execFileSync(exe, [...base, 'web', '--help'], opts);
const profile = join(home, 'profiles/web');
const data = JSON.parse(await readFile(join(profile, 'package.json')));
const pluginDir = join(profile, 'node_modules/dsh-plugin-traceway');
await mkdir(pluginDir, { recursive: true });
execFileSync('tar', ['-xf', pkg, '-C', pluginDir, '--strip-components', '1'], { windowsHide: true });
if (desktopFixture) {
  // Only in this disposable project: present the desktop slots to the real
  // DSH frontend. Its HTTP carrier and test-only route replace Electron IPC.
  const client = join(pluginDir, 'client.js');
  const source = await readFile(client, 'utf8');
  const fixtureSource = source.replace(
    /const desktop\s*=\s*window\.location\.protocol[^;]*;/,
    'const desktop = true;',
  );
  assert.notEqual(fixtureSource, source);
  await writeFile(client, fixtureSource);
  const manifest = JSON.parse(await readFile(join(pluginDir, 'package.json'), 'utf8'));
  manifest.main = manifest.exports['.'] = './test-entry.js';
  await writeFile(join(pluginDir, 'package.json'), JSON.stringify(manifest));
  await writeFile(
    join(pluginDir, 'test-entry.js'),
    `
import { apply as install } from './core.mjs';
export const name='traceway';
export const inject=[];
export function apply(ctx,config){
 // Mirror the installed Electron transport. Authenticate in DSH, validate the
 // renderer origin and strip browser provenance headers before the actual
 // production desktop routes receive a request. Do not replace the routes.
 const desktopHost=host=>({
   get(key){
     if(key==='profileContext')return {name:'desktop'};
     if(key!=='webServer')return host.get(key);
     const web=host.get(key);
     return web&&{register(route){return web.register({...route, async handler(req,res,peer){
       if((req.headers.origin&&req.headers.origin!=='http://'+req.headers.host)||
         (req.headers['sec-fetch-site']&&req.headers['sec-fetch-site']!=='same-origin')){
         res.writeHead(403).end();return;
       }
       delete req.headers.origin;
       delete req.headers['sec-fetch-site'];
       await route.handler(req,res,peer);
     }});}};
   },
   on:(...args)=>host.on(...args),
   inject:(keys,fn)=>host.inject(keys,child=>fn(desktopHost(child))),
   effect:(fn)=>host.effect(fn),
 });
 return install(desktopHost(ctx),config);
}
export default {name,inject,apply};`,
  );
}
data.dependencies['dsh-plugin-traceway'] = 'file:' + pkg.replaceAll('\\', '/');
data.dsh.profile.bundles.push('dsh-plugin-traceway');
const adapter = join(profile, 'node_modules/traceway-fixture-adapter');
await mkdir(adapter, { recursive: true });
if (chatFixture)
  await writeFile(join(adapter, 'chat-adapter.mjs'), await readFile('tests/fixtures/chat-adapter.mjs'));
await writeFile(
  join(adapter, 'package.json'),
  JSON.stringify({ name: 'traceway-fixture-adapter', type: 'module', main: 'index.js', version: '1.0.0' }),
);
await writeFile(
  join(adapter, 'index.js'),
  `
import { appendFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
${chatFixture ? "import {chatStep,chatTurn} from './chat-adapter.mjs';" : ''}
const model={provider:'traceway-fixture',id:'traceway-local',name:'Traceway local fixture',context:{contextWindow:64000}};
const reasoner={...model,id:'traceway-reasoning',name:'Traceway Reasoning',reasoning:{efforts:[{id:'high',name:'High'}]}};
const modelFor=(id)=>id===reasoner.id?reasoner:model;
const out=(o)=>appendFileSync(${JSON.stringify(join(dir, 'observed.jsonl'))},JSON.stringify(o)+'\\n');
export const name='traceway-fixture-adapter';
export const inject=['llm','tools'];
export function apply(ctx) {
  const adapter={
    providerInfo(id){return {id,name:'Traceway offline fixture'};},
    providerRetryPolicy(){return undefined;}, imageRequestPricing(){return undefined;},
    async listModels(){return ${chatFixture ? '[model,reasoner]' : '[model]'};}, async resolveModel(_provider,id){return modelFor(id);},
    async prepareCall(_provider,id){const selected=modelFor(id);return {model:selected,stream:o=>this.stream(o,selected.id)};},
    async *stream(o,selected) {
      ${chatFixture ? 'const simulated = chatStep(o.messages,selected); if(simulated){yield* chatTurn(simulated,out,randomUUID);return;}' : ''}
      const prompt=o.messages.flatMap(m=>m.content||[]).filter(x=>x.type==='text').map(x=>x.text).join('\\n');
      if(prompt.includes('CHECK_NATIVE_TOOL_PROJECT')){
        const returned=o.messages.find(m=>m.role==='tool');
        if(!returned){
          const id='fixture_'+randomUUID().slice(0,10),name='traceway_list';
          yield {type:'block-start',index:0,blockType:'tool-call'};
          yield {type:'tool-call-delta',index:0,id,name,argumentsDelta:'{}'};
          yield {type:'block-end',index:0,block:{type:'tool-call',id,name,arguments:'{}'}};
          yield {type:'usage',usage:{inputTokens:1,outputTokens:1}};
          yield {type:'finish',reason:{kind:'tool-calls'}};
          return;
        }
        const toolData=JSON.stringify(returned);
        out({nativeDispatch:true,rightProject:toolData.includes('支付失败后收货地址被清空'),otherProject:toolData.includes('playground')});
      }
      const first=prompt.includes('你的分工 · 复现与定位'), second=prompt.includes('你的分工 · 架构与影响');
      const impl=prompt.includes('你的分工 · 修复实现'), review=prompt.includes('你的分工 · 独立审查');
      const role=first?'diagnose':second?'impact':impl?'implement':review?'review':prompt.includes('你的分工 · 回归验证')?'test':'other';
      const tool=ctx.tools.get('traceway_list');
      const listed=tool ? await tool.execute({project:'playground'}) : '';
      out({role, hasTools:o.tools?.filter(t=>t.name.startsWith('traceway_')).length||0, registry:!!tool, canRead:listed.includes('TW-'),
        general:prompt.includes('TRACEWAY_GENERAL_RULE'),arch:prompt.includes('TRACEWAY_ARCH_ONLY_RULE'),projectBrief:prompt.includes('## 正在推进与等待决定')&&prompt.includes('## 本机代码线索'),
        upstream:prompt.includes('result-diagnose')&&prompt.includes('result-impact'),
        after:prompt.includes('result-implement'),mention:prompt.includes('支付失败后收货地址被清空')});
      await new Promise(r=>setTimeout(r,120));
      const text=prompt.includes('保留用户原有表单')&&role==='other'?'当前问题指向结算页的失败分支。建议先核对支付请求返回后是否触发了表单重置，再验证原订单重试与地址保留。\\n\\n验收时请同时检查两件事：地址、商品和数量仍在；重复点击不会生成第二笔订单。':prompt.includes('仅返回 JSON 对象')?JSON.stringify({
        title:'支付失败时保留订单表单',plain:'失败以后保留输入，用户不用从头再来。',
        people:'购买者',pain:'失败时丢失表单',result:'再次打开保留输入',checks:'地址与原来一致',limits:'本次只做测试',
        questions:'',slices:[{title:'保留表单',goal:'失败后保留输入',acceptance:'重新打开地址仍在'}],
      }):prompt.includes('你是项目的需求协作者')?'测试对话：失败后要保留哪些表单内容？':'result-'+role+' from offline adapter [TW:DONE]';
      yield {type:'block-start',index:0,blockType:'text'};
      yield {type:'text-delta',index:0,text};
      yield {type:'block-end',index:0,block:{type:'text',text}};
      yield {type:'usage',usage:{inputTokens:1,outputTokens:1}};
      yield {type:'finish',reason:{kind:'stop'}};
    }
  };
  ctx.llm.registerAdapter(['traceway-fixture'],adapter);
  let ordinary=false;
  ctx.on('session/event',async (_session,event)=>{
    if (ordinary || event.type!=='turn/end')return;
    ordinary=true;
    try {
      const controller=ctx.get('sessionController');
      const {sessionId}=await controller.create({cwd:${JSON.stringify(workspace)},sessionId:randomUUID()});
      await controller.prompt({sessionId,requestId:randomUUID(),mode:'queue',content:[{type:'text',text:'Please explain #TW-001, no edits.'}]},new AbortController().signal);
    }catch(e){out({ordinaryError:String(e.message).slice(0,180)})}
  },{global:true});
  out({mounted:true});
}
export default {name,inject,apply};
`,
);
await writeFile(join(profile, 'package.json'), JSON.stringify(data, null, 2));
const probe = createServer();
await new Promise((r) => probe.listen(0, '127.0.0.1', r));
const port = probe.address().port;
await new Promise((r) => probe.close(r));
await writeFile(
  join(profile, 'cordis.patch.yml'),
  `- id: agent-default-model
  config:
    provider: traceway-fixture
    model: traceway-local
- id: traceway
  config:
    port: ${port}
- id: session-title-llm
  disabled: true
- id: llm-deepseek
  disabled: true
- id: llm-deepseek-account
  disabled: true
- id: llm-pi-ai
  disabled: true
- insert:
    - id: traceway-fixture-adapter
      name: traceway-fixture-adapter
`,
);
const config = execFileSync(exe, [...base, 'web', '--dump-config'], opts);
assert.match(config, /provider: traceway-fixture/);
assert.match(config, /name: traceway-fixture-adapter/);
const child = spawn(exe, [...base, 'web', '--no-open', '--port', '0'], {
  cwd: dir,
  env,
  windowsHide: true,
  stdio: ['ignore', 'pipe', 'pipe'],
});
const log = [];
let browserURL = '';
for (const stream of [child.stdout, child.stderr])
  stream.on('data', (chunk) => {
    const link = String(chunk).match(/http:\/\/(?:localhost|127\.0\.0\.1):\d+\/\?token=[^\s\x1b]+/);
    if (link) browserURL = link[0];
    for (const row of String(chunk).split(/\r?\n/))
      if (/traceway|error|failed|warn|unsupported/i.test(row) && !/token|auth|cookie|login/i.test(row))
        log.push(row.slice(0, 360).replace(/https?:\/\/\S+/g, '[local]'));
  });
const endpoint = 'http://127.0.0.1:' + port;
async function api(route, data) {
  const r = await fetch(endpoint + '/api/' + route, {
    signal: AbortSignal.timeout(6000),
    ...(data
      ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }
      : {}),
  });
  const v = await r.json();
  if (!r.ok) throw Error(v.error);
  return v;
}
const observed = async () => {
  try {
    return (await readFile(join(dir, 'observed.jsonl'), 'utf8'))
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
  } catch {
    return [];
  }
};
try {
  let studio;
  for (let n = 0; n < 100 && child.exitCode === null; n++) {
    try {
      studio = await api('studio?project=playground');
      if (studio.host.connected && (await observed()).length) break;
    } catch {}
    await delay(240);
  }
  console.log('DSH real host', execFileSync(exe, [...base, '--version'], opts).trim(), studio?.host, dir);
  assert.ok(studio?.host.connected);
  assert.match(studio.host.model, /traceway-fixture.*traceway-local/);
  assert.ok((await observed()).some((v) => v.mounted));
  const manage = (action, fields) => api('dsh/manage', { action, confirm: true, ...fields });
  const registered = await manage('register', { path: workspace });
  const project = registered.project;
  const catalog = () => api('dsh/catalog?project=' + project);
  const key = { workspace: registered.workspace, path: workspace };
  const directory = await catalog();
  console.log(
    'DSH catalog',
    directory.enabled,
    directory.items.map((x) => [x.title, x.count]),
    'companion',
    directory.companion,
  );
  assert.ok(directory.enabled && directory.selected === key.workspace);
  assert.equal((await api('board?project=' + project)).project.nativeId, key.workspace);
  await manage('rename', { ...key, title: '示例商城', expectedTitle: 'test-project' });
  assert.equal((await api('board?project=' + project)).project.title, '示例商城');
  const second = join(dir, 'second-project');
  await mkdir(second);
  const two = await manage('register', { path: second });
  const initialOrder = (await catalog()).items;
  const direction = initialOrder[0].id === two.workspace ? 'down' : 'up';
  await manage(direction, { workspace: two.workspace, path: second });
  assert.notEqual((await catalog()).items[0].id, initialOrder[0].id);
  await manage('remove', { workspace: two.workspace, path: second, title: 'second-project' });
  await access(second);
  assert.ok(!(await catalog()).items.some((w) => w.id === two.workspace));
  console.log('PASS native workspace create, rename, reorder and unregister without deleting files');
  await api('observe?project=' + project, {
    kind: 'exception',
    message: '支付失败后收货地址被清空',
    stack: 'at test (Checkout.ts:1:2)',
  });
  await api('instructions?project=' + project, { autoInject: true });
  const input = {
    goal: '核对支付失败后的表单保留逻辑与重试路径',
    acceptance: 'Use deterministic results; no actual project edits.',
    strategy: 'team',
    files: ['Checkout.ts'],
  };
  const packet = await api('prepare?project=' + project, input);
  const w = await api('tasks?project=' + project, { mode: 'dsh', input, digest: packet.digest, confirm: true });
  let latest;
  for (let n = 0; n < 140; n++) {
    await delay(250);
    latest = await api('task?project=' + project + '&id=' + w.id);
    if (['blocked', 'review'].includes(latest.state)) break;
  }
  const events = (await observed()).filter((x) => x.role && x.role !== 'other');
  console.log('Observed', events);
  console.log(
    'Jobs',
    latest.jobs.map((j) => [j.role, j.status, j.result?.summary?.slice(0, 180)]),
  );
  assert.equal(latest.state, 'review');
  assert.equal(new Set(latest.jobs.map((j) => j.sessionId)).size, 5);
  assert.equal(events.length, 5);
  assert.ok(events.every((x) => x.general && x.registry && x.canRead && x.hasTools === 15));
  assert.deepEqual(
    events.filter((x) => x.arch).map((x) => x.role),
    ['impact'],
  );
  assert.ok(events.find((x) => x.role === 'implement').upstream);
  assert.ok(events.filter((x) => ['review', 'test'].includes(x.role)).every((x) => x.after));
  for (let i = 0; i < 40 && !(await observed()).some((x) => x.role === 'other'); i++) await delay(200);
  const ordinary = (await observed()).find((x) => x.role === 'other');
  console.log('Ordinary chat mention', ordinary);
  assert.ok(ordinary?.mention && ordinary.general && !ordinary.arch);
  const synced = await api('conversations?project=' + project, { action: 'sync' });
  assert.ok(synced.count >= 6);
  const library = await api('library?project=' + project);
  const thread = library.threads.find((t) => t.group !== 'Agent 协作');
  assert.ok(thread && thread.count === 0);
  const recent = await api('conversations?project=' + project, { action: 'read', id: thread.id });
  assert.ok(recent.turns.some((m) => m.who === 'user' && m.body.includes('#TW-001')));
  assert.ok(recent.turns.some((m) => m.who === 'assistant' && m.body.includes('result-other')));
  assert.ok(!recent.turns.some((m) => m.body.includes('支付失败后收货地址被清空')));
  const doc = await api('requirements?project=' + project, { title: '保留订单表单' });
  const req = 'requirement?project=' + project + '&id=' + doc.id;
  const follow = async (action) => {
    let d = await api(req, { action, version: 1, confirm: true, text: '和我讨论如何保留表单' });
    for (let n = 0; n < 80 && d.pending; n++) {
      await delay(150);
      d = await api(req);
    }
    assert.ok(!d.error, d.error);
    return d;
  };
  const first = await follow('talk');
  assert.match(first.turns.at(-1).body, /保留哪些/);
  const draft = await follow('aiDraft');
  assert.equal(draft.version, 2);
  assert.equal(draft.session, first.session);
  assert.equal(draft.content.slices.length, 1);
  assert.equal(draft.confirmed, undefined);
  const next = await manage('new', key);
  const native = { ...key, session: next.session };
  let chat = (await catalog()).sessions.find((r) => r.session === next.session);
  assert.ok(chat?.blank, 'New DSH session must be available before any prompt');
  await manage('title', { ...native, expectedTitle: chat.title, title: '付款问题跟进' });
  chat = (await catalog()).sessions.find((r) => r.session === next.session);
  assert.equal(chat.title, '付款问题跟进');
  await manage('pin', native);
  assert.ok((await catalog()).sessions.find((r) => r.session === next.session).pinned);
  await manage('unpin', native);
  const delivery = {
    kind: 'send',
    session: next.session,
    requestId: randomUUID(),
    text: '请结合 #项目进展 和 #REQ-001 检查 #TW-001，保留用户原有表单。',
    confirm: true,
  };
  const handoff = await api('dsh/deliver?project=' + project, delivery);
  const retry = await api('dsh/deliver?project=' + project, delivery);
  assert.equal(retry.id, handoff.id);
  let receipt = handoff;
  for (let i = 0; i < 60 && ['queued', 'running'].includes(receipt.state); i++) {
    await delay(120);
    receipt = await api('dsh/receipt?project=' + project + '&id=' + handoff.id);
  }
  console.log('Continuation receipt:', receipt.state, receipt.reason || '');
  assert.equal(receipt.state, 'done');
  assert.match(receipt.output, /结算页/);
  assert.ok((await observed()).some((x) => x.projectBrief));
  const msgs = await api('dsh/messages?project=' + project + '&session=' + next.session);
  assert.equal(msgs.turns.filter((m) => m.who === 'user').length, 1);
  await manage('archive', native);
  assert.ok((await catalog()).sessions.find((r) => r.session === next.session).archived);
  await manage('restore', native);
  assert.ok(!(await catalog()).sessions.find((r) => r.session === next.session).archived);
  console.log(
    'PASS native session create, title, pin, continue, real receipt, idempotent request, archive and restore',
  );
  const toolSession = await manage('new', key);
  await manage('title', {
    ...key,
    session: toolSession.session,
    expectedTitle: '新会话',
    title: '项目上下文核对',
  });
  const realInvocation = await api('dsh/deliver?project=' + project, {
    ...delivery,
    session: toolSession.session,
    requestId: randomUUID(),
    text: 'CHECK_NATIVE_TOOL_PROJECT',
  });
  for (let n = 0; n < 68; n++) {
    if ((await observed()).some((x) => x.nativeDispatch)) break;
    await delay(180);
  }
  const checkScope = (await observed()).find((x) => x.nativeDispatch);
  console.log(
    'Native tool dispatch',
    checkScope,
    (await api('dsh/receipt?project=' + project + '&id=' + realInvocation.id)).state,
  );
  assert.ok(checkScope?.rightProject && !checkScope.otherProject);
  if (process.argv.includes('--ui') || desktopFixture) {
    assert.ok(browserURL, 'The disposable Web profile did not emit a local sign-in URL');
    const browser = await chromium.launch({ channel: 'chrome', headless: true });
    try {
      const page = await browser.newPage({
        viewport: { width: 1440, height: 930 },
        locale: 'zh-CN',
        deviceScaleFactor: docs ? 1.3 : 1,
        reducedMotion: 'reduce',
      });
      const output = [];
      page.on('pageerror', (e) => output.push(e.message.slice(0, 190)));
      page.on('console', (msg) => {
        if (msg.type() === 'error' && /traceway|slots|module/i.test(msg.text()))
          output.push(msg.text().slice(0, 160));
      });
      await page.goto(browserURL, { waitUntil: 'domcontentloaded' });
      await page
        .locator('body')
        .getByText(/寻迹|Chat|会话|对话|New chat|project|工作区/i)
        .first()
        .waitFor({ timeout: 10000 })
        .catch(() => {});
      await page.waitForTimeout(900);
      await page
        .getByRole('button', { name: '继续', exact: true })
        .click({ timeout: 4000 })
        .catch(() => {});
      await page
        .getByText('未分组', { exact: true })
        .first()
        .click({ timeout: 3500 })
        .catch(() => {});
      await page.waitForTimeout(800);
      console.log(
        'Available controls',
        (await page.getByRole('button').allInnerTexts()).slice(0, 26).join('|').slice(0, 410),
      );
      await page
        .getByText('付款问题跟进', { exact: true })
        .first()
        .click({ timeout: 3000 })
        .catch(() => {});
      await page.waitForTimeout(950);
      const body = await page.locator('body').innerText();
      console.log('Isolated DSH UI', body.replace(/https?:[^\s]+/g, '[local]').slice(0, 550), output);
      if (chatFixture && !desktopFixture) {
        const shots = resolve('.run/native-web');
        await mkdir(shots, { recursive: true });
        const { verifyChat } = await import('./fixtures/chat-ui.mjs');
        await verifyChat({
          page,
          api,
          project,
          session: next.session,
          second: toolSession.session,
          observed,
          output,
          shots,
          web: true,
        });
      } else if (desktopFixture) {
        const shots = resolve('.run/engineering-review');
        await mkdir(shots, { recursive: true });
        const shot = async (name) => page.screenshot({ path: join(shots, name + '.png') });
        const tool = page.getByRole('button', { name: '寻迹工具', exact: true });
        const frame = page.frameLocator('iframe[title="当前聊天的寻迹工具"]');
        const menu = page.getByRole('dialog', { name: '选择寻迹工具' });
        const composer = page.locator('[contenteditable="true"]').last();
        const before = (await observed()).length;
        try {
          page.setDefaultTimeout(8000);
          await tool.waitFor();
          if (chatFixture) {
            const { verifyChat } = await import('./fixtures/chat-ui.mjs');
            await verifyChat({
              page,
              api,
              project,
              session: next.session,
              second: toolSession.session,
              observed,
              output,
              shots,
            });
          }
          await composer.click();
          await page.keyboard.insertText('写一份给新用户的快速上手指南，说明如何验证订单流程。');
          await tool.click();
          await menu.waitFor();
          await page.mouse.move(710, 205);
          await page.waitForTimeout(470);
          await shot('DSH-chat-menu');
          await menu
            .getByRole('button', { name: /^专家协作/ })
            .first()
            .click();
          await frame.getByRole('button', { name: '用输入框文字', exact: true }).click();
          await frame.getByRole('button', { name: '草稿作为补充材料', exact: true }).waitFor();
          assert.match(await frame.getByLabel('协作目标', { exact: true }).inputValue(), /快速上手指南/);
          await page.mouse.move(682, 86);
          await page.waitForTimeout(3500);
          await shot('DSH-team-form');
          await frame.getByRole('button', { name: '预览分工', exact: true }).click();
          await frame.getByRole('button', { name: '按此分工启动', exact: true }).waitFor();
          await page.mouse.move(710, 92);
          await page.waitForTimeout(420);
          await shot('DSH-team-preview');
          await frame.getByRole('button', { name: '插入当前草稿', exact: true }).click();
          await page.locator('iframe[title="当前聊天的寻迹工具"]').waitFor({ state: 'detached' });
          const after = await composer.innerText();
          assert.match(after, /快速上手指南/);
          assert.match(after, /内容策划/);
          if (!chatFixture) assert.equal((await observed()).length, before);
          await tool.click();
          await menu.getByRole('button', { name: '打开寻迹工作台', exact: true }).click();
          await page
            .frameLocator('iframe[title="寻迹项目工作台"]')
            .getByText('DSH 项目与会话', { exact: true })
            .first()
            .waitFor();
          await page.getByRole('button', { name: '返回聊天', exact: true }).click();
          await tool.waitFor();
          assert.match(await composer.innerText(), /内容策划/);
          assert.deepEqual(output, []);
          console.log(
            'PASS authentic DSH frontend · desktop slots, current draft capture, expert preview, unsent insertion and round trip',
          );
        } catch (error) {
          await shot('DSH-chat-error').catch(() => {});
          console.error(
            'Desktop fixture failed',
            String(error),
            output,
            await frame
              .locator('body')
              .innerText({ timeout: 1800 })
              .then((s) => s.slice(0, 500))
              .catch(() => ''),
          );
          throw error;
        }
      } else {
        const anchor = page.getByRole('link', { name: '打开寻迹工作台' });
        await anchor.first().waitFor({ timeout: 5000 });
        const link = new URL(await anchor.first().getAttribute('href'));
        const from = new URLSearchParams(link.hash.slice(1)).get('session');
        assert.ok(from, 'native DSH entry must identify its current session');
        assert.equal((await api('session-target', { session: from })).id, project);
        console.log('Composer link uses dynamic port', link.origin === endpoint);
        const countBefore = (await observed()).length;
        const composer = page.locator('[contenteditable="true"]').last();
        await composer.click({ timeout: 4000 });
        await page.keyboard.insertText('原来的草稿保留 ');
        await page.getByRole('button', { name: '寻迹 · 引用项目资料' }).click({ timeout: 5000 });
        const picker = page.getByRole('dialog', { name: '寻迹项目资料' });
        await picker.waitFor({ timeout: 4000 });
        await picker
          .getByText('支付失败后收货地址被清空', { exact: true })
          .waitFor({ timeout: 5000 })
          .catch(async () => {
            console.log('Picker', await picker.innerText(), output);
            throw Error('native cards unavailable');
          });
        await page.mouse.move(30, 30);
        await page.screenshot({ path: join(dir, 'native-picker.png') });
        if (docs) await page.screenshot({ path: 'docs/DSH对话内引用.png' });
        await picker.getByRole('button', { name: '插入草稿' }).first().click();
        await picker.waitFor({ state: 'hidden', timeout: 3500 }).catch(async () => {
          console.log('Insert status', await picker.innerText(), output);
          throw Error('native insertion unavailable');
        });
        assert.match(await composer.innerText(), /原来的草稿保留/);
        assert.match(await composer.innerText(), /#TW-001/);
        assert.equal((await observed()).length, countBefore);
        assert.equal(link.origin, endpoint);
        console.log('PASS native picker inserts issue into existing unsent DSH composer');
        await page.getByRole('button', { name: '寻迹 · 引用项目资料' }).click();
        await picker.getByRole('button', { name: '会话', exact: true }).click();
        await picker.getByRole('button', { name: '选择消息', exact: true }).first().click({ timeout: 6000 });
        await picker.getByRole('checkbox').first().check();
        await picker.getByRole('button', { name: '插入所选 1 条' }).click();
        await picker.waitFor({ state: 'hidden', timeout: 6000 });
        assert.match(await composer.innerText(), /参考同项目会话/);
        assert.equal((await observed()).length, countBefore);
        console.log('PASS cross-chat excerpt stays in composer draft, no extra model turn');
        const [workbench] = await Promise.all([
          page.context().waitForEvent('page', { timeout: 5000 }),
          anchor.first().click(),
        ]);
        workbench.setDefaultTimeout(5500);
        workbench.on('pageerror', (e) => output.push(e.message.slice(0, 150)));
        const wbButton = (label, scope = workbench) =>
          scope.getByRole('button', { name: label, exact: true }).first();
        const press = (label, scope) => wbButton(label, scope).click();
        const dialog = workbench.locator('dialog[open]').last();
        await workbench.locator('.project strong').filter({ hasText: '示例商城' }).waitFor({ timeout: 6000 });
        console.log('PASS real Web composer link → matching project');
        try {
          await workbench.locator('.ds-chat-heading h2').filter({ hasText: '付款问题跟进' }).waitFor();
          await workbench.locator('.ds-message.user').first().waitFor();
          assert.equal(new URLSearchParams(new URL(workbench.url()).hash.slice(1)).get('chat'), next.session);
          await workbench.screenshot({ path: join(dir, 'native-room.png') });
          if (docs) await workbench.screenshot({ path: 'docs/DSH项目会话.png' });
          for (const width of [1440, 1051, 900, 760, 390, 320, 1440]) {
            await workbench.setViewportSize({ width, height: 900 });
            const overflow = await workbench.evaluate(() =>
              [
                ...document.querySelectorAll(
                  '.ds-room,.ds-detail,.ds-threads,.ds-write,.topbar,.ds-selection,.ds-chat-heading,.workspace,html',
                ),
              ]
                .filter((el) => el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1)
                .map((el) => [el.className, el.scrollWidth, el.clientWidth]),
            );
            assert.deepEqual(overflow, [], 'layout ' + width + ': ' + JSON.stringify(overflow));
            if (width === 390) await workbench.screenshot({ path: join(dir, 'native-mobile.png') });
          }
          await press('管理项目');
          await dialog.getByText('示例商城', { exact: true }).first().waitFor();
          await workbench.screenshot({ path: join(dir, 'native-spaces.png') });
          await press('关闭', dialog);
          await press('DSH 会话操作');
          await press('在 DSH 置顶');
          await press('确认并同步', dialog);
          await workbench.locator('.ds-thread[aria-current=true] .lucide-pin').waitFor();
          assert.ok((await catalog()).sessions.find((t) => t.session === next.session).pinned);
          await press('DSH 会话操作');
          await press('设为常用交接');
          await workbench.locator('.ds-message.user input').first().check();
          await press('建立任务');
          await dialog.locator('.intent textarea').first().waitFor();
          assert.match(await dialog.getByLabel('已选讨论').inputValue(), /保留用户原有表单/);
          await press('创建协作任务', dialog);
          await workbench.locator('.work-links button').filter({ hasText: '来源 · 付款问题跟进' }).click();
          await workbench.locator('.ds-title h2').filter({ hasText: '付款问题跟进' }).waitFor();
          await press('项目进展');
          await dialog.getByText('目标 DSH 会话', { exact: false }).first().waitFor();
          assert.match(await dialog.locator('textarea').inputValue(), /正在推进与等待决定/);
          await press('关闭', dialog);
          await press('问题收件箱');
          await workbench.locator('.inspector .highlight').first().waitFor();
          await press('更多操作');
          await press('带回 DSH 会话');
          await dialog.locator('select').waitFor();
          assert.equal(await dialog.locator('select').inputValue(), next.session);
          assert.ok(await wbButton('发送到所选会话', dialog).isDisabled());
          await dialog.locator('textarea').fill('补充要求：错误时保留收货信息并说明如何复测。');
          await workbench.screenshot({ path: join(dir, 'native-handoff.png') });
          if (docs) await workbench.screenshot({ path: 'docs/DSH回传.png' });
          await press('只暂存，不发送', dialog);
          await dialog.getByText('已暂存到这条会话，尚未发送').waitFor();
          await page.bringToFront();
          await page.getByRole('button', { name: '寻迹 · 引用项目资料' }).click({ timeout: 3000 });
          await picker.getByText('当前会话待插入', { exact: false }).waitFor({ timeout: 4500 });
          await picker.getByRole('button', { name: '插入草稿' }).first().click();
          await picker.waitFor({ state: 'hidden', timeout: 3500 });
          const preserved = await composer.innerText();
          assert.match(preserved, /原来的草稿保留/);
          assert.match(preserved, /#TW-001/);
          assert.match(preserved, /补充要求/);
          assert.equal((await observed()).length, countBefore);
          await workbench.bringToFront();
          await press('查看原会话', dialog);
          await workbench.getByLabel('继续当前 DSH 对话').fill('确认回传收到，本次只做对话。');
          await press('预览交接');
          await dialog.getByRole('checkbox').check();
          await press('发送到所选会话', dialog);
          await dialog.getByText('本轮对话已结束').waitFor({ timeout: 12000 });
          await press('查看原会话', dialog);
          await workbench
            .locator('.ds-message.user')
            .filter({ hasText: '确认回传收到' })
            .waitFor({ timeout: 12000 });
          assert.equal((await observed()).length, countBefore + 1, 'direct send only once');
          assert.equal(await workbench.getByLabel('继续当前 DSH 对话').inputValue(), '');
          await workbench.goto(endpoint + '/#p=' + project + '&view=inbox&i=TW-001');
          await workbench.locator('.inspector .highlight').first().waitFor();
          await press('更多操作');
          await press('带回 DSH 会话');
          await dialog
            .locator('select option')
            .filter({ hasText: '付款问题跟进' })
            .first()
            .waitFor({ state: 'attached' });
          assert.equal(await dialog.locator('select').inputValue(), next.session);
          await press('关闭', dialog);
          assert.ok(!output.length, JSON.stringify(output));
          console.log(
            'PASS DSH Web ↔ workspace ↔ selected messages, native pin, unsent draft + explicit original-session continuation',
          );
        } catch (e) {
          await workbench.screenshot({ path: join(dir, 'workbench-error.png') });
          console.log('Workbench failure:', (await workbench.locator('body').innerText()).slice(-720), output);
          throw e;
        }
      }
    } finally {
      await browser.close();
    }
  }
  console.log(
    'PASS DSH host + 15 native tools + five distinct local sessions + real host events + scoped rules + on-demand public history + requirement dialogue and JSON document. Model content was deterministic, local only.',
  );
} catch (e) {
  console.log('Harness diagnostics', log.slice(-25), await observed());
  throw e;
} finally {
  if (child.exitCode === null) {
    const done = once(child, 'exit');
    child.kill();
    await done;
  }
}
