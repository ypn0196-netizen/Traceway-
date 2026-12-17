import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, mkdir, symlink, rm, utimes } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { ProjectIndex } from '../src/server/indexer';
import { parseEvent } from '../src/server/input';
import { routeScore } from '../src/server/analyze';
import { stackFrames } from '../src/shared/stack';

async function make(t: TestContext, files: Record<string, string>) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'traceway-index-'));
  const root = path.join(dir, 'app');
  t.after(() => rm(dir, { recursive: true, force: true }));
  for (const [name, text] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(root, name)), { recursive: true });
    await writeFile(path.join(root, name), text);
  }
  const index = new ProjectIndex(root);
  await index.refresh();
  return { index, dir, root };
}
const failure = (value = {}) =>
  parseEvent(
    {
      kind: 'request',
      url: '/v1/orders/5',
      status: 500,
      method: 'POST',
      message: 'CANNOT_CHARGE · payment failed',
      ...value,
    },
    'cli',
    10,
  );

test('indexes AST calls, mount paths, and a reachable throw site while preserving evidence order', async (t) => {
  const { index } = await make(t, {
    'server/app.ts': "import { router } from './routes.js';\napp.use('/v1', router);",
    'server/routes.ts':
      "import { charge } from './charge.js';\nrouter.post('/orders/:id', pay);\nfunction pay() { return charge(); }",
    'server/charge.ts': "export function charge() {\n  throw Error('CANNOT_CHARGE');\n}",
    'web/pay.ts': "function submit(id) {\n  return fetch(`/v1/orders/${id}`, { method: 'POST' });\n}",
    'unrelated.ts': "throw Error('CANNOT_CHARGE');",
  });
  const { locations, startAt } = index.locate(failure());
  assert.deepEqual(
    locations.map((x) => [x.role, x.file, x.line]),
    [
      ['origin', 'web/pay.ts', 2],
      ['handler', 'server/routes.ts', 2],
      ['literal', 'server/charge.ts', 2],
    ],
  );
  assert.equal(locations[startAt]?.certainty, 'matched');
  assert.equal(startAt, 2);
  const plain = index.locate(failure({ message: 'internal server error' }));
  assert.equal(plain.locations[plain.startAt]?.role, 'handler');
  assert.equal(plain.locations.at(-1)?.role, 'callee');
  assert.equal(plain.locations.at(-1)?.certainty, 'possible');
});
test('two same-name source paths stay ambiguous and exact runtime paths win', async (t) => {
  const { index } = await make(t, {
    'one/src/box.ts': 'export const x=1;',
    'two/src/box.ts': 'export const x=2;',
    'web/src/cart.tsx': 'export const Cart=1;',
  });
  assert.equal(index.resolve('src/box.ts'), undefined);
  assert.equal(index.resolve('box.ts'), undefined);
  assert.equal(index.resolve('webpack:///./two/src/box.ts?123'), 'two/src/box.ts');
  assert.equal(index.resolve('http://127.0.0.1:5173/@fs/D:/demo/web/src/cart.tsx?t=33'), 'web/src/cart.tsx');
  assert.equal(index.resolve('D:\\work\\one\\src\\box.ts'), 'one/src/box.ts');
});
test('literal HTTP routes outrank placeholders; equal candidates remain unconfirmed', async (t) => {
  assert.ok(routeScore('/users/me', '/users/me') > routeScore('/users/:id', '/users/me'));
  assert.ok(routeScore('/orders/{id}', '/orders/11') > routeScore('/orders/*', '/orders/11'));
  assert.equal(routeScore('/products/:id/detail', '/products/11'), 0);
  const { index } = await make(t, {
    'one.ts': "app.post('/v1/orders/:id', first)",
    'two.ts': "app.post('/v1/orders/:value', second)",
  });
  assert.ok(index.locate(failure()).locations.every((l) => l.certainty === 'possible'));
  assert.equal(index.locate(failure()).locations.length, 2);
});
test('Python, Go, Java, Vue and Next surfaces yield actionable locations', async (t) => {
  const { index } = await make(t, {
    'app.py': '@app.post("/p/{id}")\ndef pay(): pass',
    'router.go': 'r.POST("/go/:id", pay)',
    'Controller.java': '@RequestMapping("/api")\nclass Api {\n@PostMapping("/orders/{id}")\nvoid f() {}\n}',
    'src/app/api/user/[id]/route.ts': 'export async function POST() {}',
    'Page.vue': '<template><div/></template>\n<script setup>\nfetch("/p/1", { method: "POST" });\n</script>',
  });
  for (const [url, file] of [
    ['/p/1', 'app.py'],
    ['/go/8', 'router.go'],
    ['/api/orders/2', 'Controller.java'],
    ['/api/user/4', 'src/app/api/user/[id]/route.ts'],
  ]) {
    const match = index.locate(failure({ url })).locations.find((l) => l.role === 'handler');
    assert.equal(match?.file, file, url);
  }
  assert.equal(index.locate(failure({ url: '/p/1' })).locations.find((l) => l.role === 'origin')?.line, 3);
});
test('uses inline source maps that refer to a real indexed file only', async (t) => {
  const map = Buffer.from(
    JSON.stringify({ version: 3, names: [], sources: ['src/page.ts'], mappings: 'AACA' }),
  ).toString('base64');
  const { index } = await make(t, {
    'src/page.ts': 'export function fn() {\n  throw Error();\n}',
    'app.js': 'throw Error()\n//# sourceMappingURL=data:application/json;base64,' + map,
  });
  const match = index.locate(
    parseEvent({ kind: 'exception', message: 'boom', stack: 'at render (app.js:1:3)' }, 'cli', 1),
  ).locations[0];
  assert.equal(match?.file, 'src/page.ts');
  assert.equal(match?.line, 2);
  assert.match(match?.basis || '', /Source Map/);
});
test('a configured production map resolves real project sources and never serves generated or embedded files', async (t) => {
  const { index } = await make(t, {
    'traceway.json': JSON.stringify({ sourceMaps: ['dist/assets', '../outside'] }),
    'dist/assets/client-abc.js.map': JSON.stringify({
      version: 3,
      names: [],
      sources: ['../../src/original.ts'],
      mappings: 'AAEA',
      sourcesContent: ['outside content'],
    }),
    'dist/assets/client-abc.js': 'throw Error();',
    'src/original.ts': 'export function example() {\n  const a = 1;\n  throw Error();\n}',
  });
  const loc = index.locate(
    parseEvent(
      { kind: 'exception', message: 'error', stack: 'at fn (https://my.store/assets/client-abc.js:1:1)' },
      'extension',
      1,
    ),
  ).locations[0];
  assert.equal(loc?.file, 'src/original.ts');
  assert.equal(loc?.line, 3);
  assert.match(loc!.basis, /Source Map/);
  assert.ok(index.notices.some((n) => n.includes('相对目录')));
  assert.equal(index.files.size, 1);
  assert.doesNotMatch(JSON.stringify(await index.snippet(loc!.file, 3, 5)), /outside content/);
});
test('a replaced file or link does not expose text outside the approved index', async (t) => {
  const { index, dir, root } = await make(t, {
    'a/main.ts': 'export const marker=1;',
    '.env': 'hidden',
    'node_modules/pkg/x.ts': 'hidden',
    'dist/main.js': 'hidden',
    '../blocked/main.ts': 'not in project',
  });
  assert.equal(index.files.size, 1);
  await assert.rejects(index.snippet('../blocked/main.ts', 1, 3));
  await assert.rejects(index.snippet('.env', 1, 3));
  const preview = await index.snippet('a/main.ts', 8, 5);
  assert.equal(preview.shifted, true);
  assert.match(preview.editor, /^vscode:\/\/file\//);
  await rm(path.join(root, 'a'), { recursive: true });
  await symlink(path.join(dir, 'blocked'), path.join(root, 'a'), 'junction');
  await assert.rejects(index.snippet('a/main.ts', 1, 3));
  await index.refresh();
  assert.equal(index.files.size, 0);
});
test('rescan invalidates stale lines, removes deleted routes, skips malformed rule files', async (t) => {
  const { index, root } = await make(t, {
    'routes.ts': "app.post('/v1/orders/:id', f);",
    'traceway.json': '{ broken',
  });
  assert.ok(index.notices[0]?.includes('traceway.json'));
  assert.equal(index.endpoints.length, 1);
  await writeFile(path.join(root, 'routes.ts'), "app.post('/orders/v2', f);");
  await utimes(path.join(root, 'routes.ts'), new Date(), new Date(Date.now() + 1000));
  assert.equal((await index.snippet('routes.ts', 1, 2)).shifted, true);
  await Promise.all([index.refresh(), index.refresh()]);
  assert.equal(index.locate(failure()).locations.length, 0);
  assert.equal(index.endpoints[0]?.route, '/orders/v2');
  await rm(path.join(root, 'routes.ts'));
  await index.refresh();
  assert.equal(index.endpoints.length, 0);
});
test('Python tracebacks and compiler diagnostics focus the innermost business line', () => {
  assert.equal(
    stackFrames(
      'Traceback (most recent call last):\n  File "cli.py", line 22, in run\n  File "cart.py", line 6, in add\nValueError: missing',
    )[0]?.file,
    'cart.py',
  );
  assert.equal(stackFrames('src/user.ts(32,9): error TS2322: Invalid property')[0]?.line, 32);
});
test('production feedback resolves explicit test IDs while missing browser frames use indexed error literals', async (t) => {
  const { index } = await make(t, {
    'src/Cart.tsx': 'export const Cart = () => (\n  <button data-testid="cart-pay">Pay</button>\n);',
    'src/Main.vue': '<template>\n  <div id="receipt-total"></div>\n</template>',
    'core/log.js': "console.error('bad order state');",
  });
  const locate = (element: string) =>
    index.locate(parseEvent({ kind: 'feedback', message: 'misaligned', element }, 'manual', 1)).locations[0];
  assert.equal(locate('button[data-testid="cart-pay"]')?.file, 'src/Cart.tsx');
  assert.equal(locate('div#receipt-total')?.line, 2);
  assert.equal(locate('button#not-found'), undefined);
  const hit = index.locate(parseEvent({ kind: 'console', message: 'bad order state' }, 'extension', 1))
    .locations[0];
  assert.equal(hit?.file, 'core/log.js');
  assert.equal(hit?.certainty, 'matched');
});
