import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { cp, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Traceway } from '../src/server/service';
import { registerCompanion, type WebOwner } from '../src/server/dsh-web';

// The host evaluates a root slot's inject function once and retains the result
// while switching between chat and main panels. Reuse that exact object here.
test('desktop sidebar, chat, return and a different chat share one cached root injection', async () => {
  const source = await readFile('plugin/client.js', 'utf8');
  const slots = new Map<string, { options: any; component: React.ComponentType<any> }>();
  let current: string | null = null;
  let changed = () => {};
  const ctx = {
    slots: {
      inject: (_key: string, create: () => void) => create(),
      register: (options: any, component: React.ComponentType<any>) =>
        slots.set(options.name, { options, component }),
    },
    effect: (setup: () => void) => setup(),
    layout: {
      selectPanel(id: string | null) {
        current = id;
        changed();
      },
      panelInfo: {
        getSnapshot: () => ({ activePanelId: current }),
        subscribe(listener: () => void) {
          changed = listener;
          return () => {};
        },
      },
    },
  };
  function mount(protocol: string) {
    const window = {
      location: { protocol, hostname: 'app' },
      __ModuleLoader__: { load: (definition: any) => definition.factory(() => React).apply(ctx) },
    };
    runInNewContext(source, { window, URL, encodeURIComponent });
  }
  mount('dsh-app:');
  const main = slots.get('main')!;
  const panel = slots.get('sidebar.panellist')!;
  assert.equal(panel.options.id, main.options.key);
  assert.equal(panel.options.label, '寻迹');
  const props = main.options.inject();
  const render = () => renderToStaticMarkup(React.createElement(main.component, props));
  const dock = slots.get('conversation.composer.dock')!;
  ctx.layout.selectPanel(panel.options.id);
  assert.match(render(), /src="\/traceway\/workbench\/index.html"/);
  for (const id of ['first?chat=home', 'second 汉字']) {
    props.back();
    assert.equal(current, null);
    const entry = dock.options.inject(id);
    const html = renderToStaticMarkup(React.createElement(dock.component, entry));
    assert.match(html, /打开寻迹工作台/);
    assert.doesNotMatch(html, /target="_blank"/);
    entry.openWorkbench(entry.tracewaySession);
    assert.equal(current, panel.options.id);
    assert.ok(render().includes('#session=' + encodeURIComponent(id)));
  }
  props.back();
  ctx.layout.selectPanel(panel.options.id);
  assert.doesNotMatch(render(), /#session=/);
  slots.clear();
  mount('http:');
  assert.deepEqual([...slots.keys()], ['conversation.composer.dock']);
});

test('desktop panel serves the installed UI and API only through owner routes and unregisters cleanly', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'traceway-panel-'));
  const routes = new Map<string, Parameters<WebOwner['register']>[0]>();
  const web: WebOwner = {
    register(route) {
      routes.set(route.path, route);
      return () => {
        routes.delete(route.path);
      };
    },
  };
  const service = new Traceway({ assets: dir, home: join(dir, 'home'), demo: false, port: 0 });
  const base = '/traceway/workbench';
  let kind = 'owner';
  const server = createServer((req, res) => {
    const route = routes.get(base);
    if (!route) {
      res.writeHead(404).end();
      return;
    }
    void route.handler(req, res, { principal: { kind } });
  });
  t.after(async () => {
    server.closeAllConnections();
    server.close();
    await service.stop();
    await rm(dir, { recursive: true, force: true });
  });
  await cp('playground', join(dir, 'playground'), { recursive: true });
  await mkdir(join(dir, 'ui'));
  await cp('src/ui/index.html', join(dir, 'ui/index.html'));
  await service.start();
  const unloadWeb = registerCompanion(web, service);
  assert.equal(routes.has(base), false);
  unloadWeb();
  const unload = registerCompanion(web, service, true);
  assert.equal(routes.get(base)?.kind, 'prefix');
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const endpoint = 'http://127.0.0.1:' + address.port + base;
  const ui = await fetch(endpoint + '/index.html');
  assert.equal(ui.status, 200);
  assert.match(ui.headers.get('content-security-policy') || '', /frame-ancestors 'self'/);
  const html = await ui.text();
  assert.ok(html.includes('name="traceway-service" content="' + service.url + '"'));
  assert.match(html, /src="\.\/app.js"/);
  const separate = await fetch(service.url + '/');
  assert.match(separate.headers.get('content-security-policy') || '', /frame-ancestors 'none'/);
  assert.equal((await fetch(service.url + base + '/index.html')).status, 404);
  assert.equal((await fetch(endpoint + '/api/board?project=playground')).status, 200);
  const post = (mark: boolean) =>
    fetch(endpoint + '/api/targets', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(mark ? { 'X-Traceway-Panel': '1' } : {}) },
      body: '{}',
    });
  assert.equal((await post(true)).status, 200);
  assert.equal((await post(false)).status, 403);
  assert.equal(
    (await fetch(endpoint + '/index.html', { headers: { Origin: 'https://unrelated.invalid' } })).status,
    403,
  );
  kind = 'guest';
  assert.equal((await fetch(endpoint + '/api/board')).status, 403);
  assert.equal((await post(true)).status, 403);
  unload();
  assert.equal(routes.size, 0);
});
