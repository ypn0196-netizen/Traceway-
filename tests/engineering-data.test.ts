import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import fs from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { DatabaseSync } from 'node:sqlite';
import { execFileSync } from 'node:child_process';
import ts from 'typescript';
import { Traceway } from '../src/server/service';
import { parseSchema, maskRows } from '../src/server/engineering/data';
import { splitDocument } from '../src/server/engineering/documents';
import { shortFetch } from '../src/server/engineering/connectors';
import type { Fields, Report, ToolId } from '../src/shared/engineering';

async function fixture(t: TestContext) {
  const tmp = await fs.mkdtemp(join(tmpdir(), 'tw-artifacts-')),
    root = join(tmp, 'source'),
    home = join(tmp, 'storage');
  await fs.mkdir(root);
  await fs.writeFile(join(root, 'sample.ts'), 'export const title="Store"');
  const service = new Traceway({ port: 0, root, home, assets: process.cwd(), demo: false });
  await service.start();
  const engine = service.engine,
    id = service.defaultProject;
  t.after(async () => {
    await service.stop();
    await fs.rm(tmp, { recursive: true, force: true, maxRetries: 4, retryDelay: 150 });
  });
  async function run(tool: ToolId, fields: Fields = {}, failure = false) {
    const r = await engine.start(id, tool, fields, randomUUID());
    for (let n = 0; n < 1800 && r.status === 'running'; n++) await delay(22);
    if (!failure) assert.ok(['done', 'attention'].includes(r.status), tool + ' · ' + r.text);
    else assert.equal(r.status, 'failed', r.text);
    return r;
  }
  const output = async (r: Report, name: string) =>
    fs.readFile((await engine.asset(id, r.id, name)).path, 'utf8');
  return { tmp, root, home, engine, id, service, run, output };
}
function setEnvironment(t: TestContext, values: Record<string, string>) {
  for (const [k, v] of Object.entries(values)) {
    const prev = process.env[k];
    process.env[k] = v;
    t.after(() => {
      if (prev === undefined) delete process.env[k];
      else process.env[k] = prev;
    });
  }
}
function intercept(t: TestContext, handler: (url: URL, init: RequestInit) => unknown) {
  const orig = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    assert.equal(init.redirect, 'error');
    assert.equal(init.credentials, 'omit');
    const v = handler(new URL(String(input)), init);
    return v instanceof Response
      ? v
      : new Response(JSON.stringify(v), { headers: { 'content-type': 'application/json' } });
  };
  t.after(() => {
    globalThis.fetch = orig;
  });
}
function twoPageSample() {
  // Generated text-only fixture; the second page is a deliberately conflicting label.
  const a = 'BT /F1 12 Tf 48 716 Td (INVOICE 20261216) Tj ET',
    b = 'BT /F1 12 Tf 48 716 Td (CONTRACT) Tj ET';
  const defs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>',
    ...[5, 6].map(
      (n) =>
        '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 7 0 R >> >> /Contents ' +
        n +
        ' 0 R >>',
    ),
    ...[a, b].map((data) => '<< /Length ' + data.length + ' >>\nstream\n' + data + '\nendstream'),
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let pdf = '%PDF-1.4\n';
  const indexes: string[] = [];
  defs.forEach((d, i) => {
    indexes.push(String(pdf.length).padStart(10, '0') + ' 00000 n \n');
    pdf += String(i + 1) + ' 0 obj\n' + d + '\nendobj\n';
  });
  const xref = pdf.length;
  pdf +=
    'xref\n0 8\n0000000000 65535 f \n' +
    indexes.join('') +
    'trailer\n<< /Size 8 /Root 1 0 R >>\nstartxref\n' +
    xref +
    '\n%%EOF\n';
  return Buffer.from(pdf, 'ascii');
}
test('data · archive identifies the first PDF page, deconflicts names, rejects stale previews and keeps originals', async (t) => {
  const { run, root } = await fixture(t);
  const sub = join(root, 'docs');
  await fs.mkdir(sub);
  const pdf = twoPageSample();
  await fs.writeFile(join(sub, 'A.pdf'), pdf);
  await fs.writeFile(join(sub, 'a+1.txt'), 'invoice');
  await fs.writeFile(join(sub, 'a=1.txt'), 'invoice');
  const form = { location: 'project', path: 'docs', content: true };
  const preview = await run('archive', form);
  const first = preview.table!.rows.find((a) => a[0] === 'A.pdf');
  assert.equal(first?.[1], '发票', JSON.stringify(preview.table));
  assert.equal(first?.[3], 'PDF 首页');
  assert.equal(new Set(preview.table?.rows.map((row) => row[2])).size, 3);
  await fs.writeFile(join(sub, 'a+1.txt'), 'different content');
  await run('archive', { ...form, copy: true, signature: preview.version! }, true);
  const next = await run('archive', form);
  const done = await run('archive', { ...form, copy: true, signature: next.version! });
  assert.equal(done.metrics?.[2]?.value, '3');
  assert.deepEqual(await fs.readFile(join(sub, 'A.pdf')), pdf);
});
test('data · Notion and Feishu imports are paginated, scoped and do not persist credentials', async (t) => {
  const { run } = await fixture(t);
  setEnvironment(t, {
    TRACEWAY_NOTION_TOKEN: 'test-fixture-notion-private',
    TRACEWAY_FEISHU_TOKEN: 'test-fixture-feishu-private',
  });
  let count = 0;
  intercept(t, (url, init) => {
    assert.ok(!init.method || init.method === 'GET');
    count++;
    if (url.hostname === 'open.feishu.cn')
      return { code: 0, data: { content: '# 项目计划\n- 检索 → 返回正确记录' } };
    assert.equal(url.hostname, 'api.notion.com');
    const second = !!url.searchParams.get('start_cursor');
    return {
      has_more: !second,
      next_cursor: 'two',
      results: [
        {
          type: 'bulleted_list_item',
          bulleted_list_item: { rich_text: [{ plain_text: second ? '重置 → 恢复结果' : '查询 → 返回一条' }] },
        },
      ],
    };
  });
  const notion = await run('prd', {
    source: 'notion',
    value: 'https://www.notion.so/team/Brief-aaaa1111bbbb2222cccc3333dddd4444',
    save: true,
  });
  assert.equal(notion.table?.rows.length, 2);
  assert.ok(notion.doc);
  const feishu = await run('prd', { source: 'feishu', value: 'https://example.feishu.cn/docx/abcdefghij' });
  assert.equal(feishu.table?.rows[0]?.[2], '返回正确记录');
  assert.doesNotMatch(JSON.stringify([notion, feishu]), /test-fixture/);
  await run('prd', { source: 'feishu', value: 'https://unrelated.invalid/docx/abcdefghi' }, true);
  assert.equal(count, 3);
});
test('data · GitHub, Gitee and log reads leave remote systems unchanged and remove sensitive content', async (t) => {
  const { run } = await fixture(t);
  setEnvironment(t, {
    TRACEWAY_LOG_URL: 'https://logs.invalid/search',
    TRACEWAY_LOG_TOKEN: 'test-token-private',
  });
  const hosts: string[] = [];
  intercept(t, (url, init) => {
    assert.ok(!init.method || init.method === 'GET');
    hosts.push(url.hostname);
    if (url.hostname === 'logs.invalid') {
      assert.equal(url.searchParams.get('traceId'), 'error-42');
      return {
        items: [
          {
            message: 'Error: sample checkout failed password=abcde12345',
            stack: 'at checkout (sample.ts:1:2)',
          },
        ],
      };
    }
    return [{ number: 3, title: '工作区切换崩溃', body: '凭据 password=abcde12345' }];
  });
  const issues = await run('community', { platform: 'github', repo: 'demo/repo' });
  const gitee = await run('community', { platform: 'gitee', repo: 'demo/repo' });
  const logs = await run('logs', { source: 'remote', query: 'error-42' });
  assert.equal(issues.table?.rows.length, 1);
  assert.equal(gitee.table?.rows.length, 2);
  assert.equal(logs.table?.rows.length, 1);
  assert.doesNotMatch(JSON.stringify([issues, gitee, logs]), /abcde12345|test-token-private/);
  assert.deepEqual(hosts.sort(), ['api.github.com', 'gitee.com', 'gitee.com', 'logs.invalid']);
  await run('community', { platform: 'github', repo: 'bad/../repo' }, true);
});
test('data · an advisory never recommends another package’s patch and a missed lookup is explicit', async (t) => {
  const { run, root } = await fixture(t);
  await fs.writeFile(
    join(root, 'package.json'),
    JSON.stringify({ name: 'test', dependencies: { alpha: '1.0.0', '@internal/sample': '3.0.0' } }),
  );
  await fs.writeFile(
    join(root, 'package-lock.json'),
    JSON.stringify({
      lockfileVersion: 3,
      packages: {
        'node_modules/alpha': { version: '1.0.0', license: 'MIT' },
        'node_modules/@internal/sample': { version: '3.0.0', license: 'UNLICENSED' },
      },
    }),
  );
  let calls = 0;
  intercept(t, (url, init) => {
    calls++;
    assert.equal(url.hostname, 'api.osv.dev');
    if (url.pathname.endsWith('querybatch')) {
      assert.equal(init.method, 'POST');
      assert.doesNotMatch(String(init.body), /internal/);
      return { results: [{ vulns: [{ id: 'GHSA-test' }] }] };
    }
    return {
      database_specific: { severity: 'HIGH' },
      aliases: ['CVE-2026-9001'],
      affected: ['alpha', 'other'].map((name, i) => ({
        package: { ecosystem: 'npm', name },
        ranges: [{ events: [{ fixed: i ? '99.0.0' : '1.0.7' }] }],
      })),
    };
  });
  const r = await run('packages', { online: true, scoped: false });
  assert.equal(calls, 2);
  const text = JSON.stringify(r.table);
  assert.match(text, /1\.0\.7/);
  assert.doesNotMatch(text, /99\.0\.0/);
  assert.match(text, /未完成查询/);
  assert.equal(r.status, 'attention');
});
test('data · error handling bounds remote data and does not echo sensitive endpoints', async (t) => {
  intercept(t, () => new Response('123456789', { status: 200 }));
  await assert.rejects(
    shortFetch('https://example.invalid/data', {}, new AbortController().signal, 5),
    /超出限制/,
  );
});
test('data · mask removes unknown free text, preserves numeric meaning and rotates pseudonyms', async (t) => {
  const { run, output } = await fixture(t);
  const input = [
    {
      id: 33,
      freeText: 'Do not disclose this name',
      person: 'PRIVATE',
      amount_cents: 12900,
      status: 'paid',
      details: { customer_id: 33, authorization: 'hidden-user-secret' },
    },
  ];
  const first = maskRows(input),
    second = maskRows(input);
  assert.notEqual(first.data[0]?.id, second.data[0]?.id);
  assert.equal(first.data[0]?.amount_cents, 12900);
  assert.equal(first.data[0]?.id, (first.data[0]?.details as any).customer_id);
  const r = await run('mask', { value: JSON.stringify(input) });
  assert.doesNotMatch(await output(r, 'masked.json'), /Do not disclose|PRIVATE|hidden-user-secret/);
  assert.equal(r.draft, undefined);
  await run('mask', { value: 'id,id\n1,2' }, true);
});
test('data · generated relationships target explicit keys and unsupported composite keys do not silently drift', async (t) => {
  const { run, engine, id } = await fixture(t);
  const schema =
    'CREATE TABLE parent (key_id INTEGER PRIMARY KEY, name TEXT);\nCREATE TABLE child (id INTEGER PRIMARY KEY, ref INTEGER REFERENCES parent(key_id), amount INTEGER);';
  const r = await run('mock', { schema, format: 'sqlite', count: 2000, seed: 'contract-check' });
  const db = new DatabaseSync((await engine.asset(id, r.id, 'sample.sqlite')).path, { readOnly: true });
  try {
    assert.equal(db.prepare('select count(*) n from child c join parent p on p.key_id=c.ref').get()?.n, 2000);
    assert.equal(db.prepare('pragma foreign_key_check').all().length, 0);
  } finally {
    db.close();
  }
  assert.throws(() => parseSchema('CREATE TABLE notes (v INT, u INT, PRIMARY KEY(v,u));'));
});
test('data · Markdown PRD tables and generated API clients work with required path and query parameters', async (t) => {
  const { run, output } = await fixture(t);
  const doc = splitDocument(
    '# 方案\n| 任务 | 验收条件 |\n|---|---|\n| 读取 | 显示标题 |\n| 清空 | 保留版本 |\n',
  );
  assert.equal(doc.slices.length, 2);
  assert.equal(doc.slices[0]?.acceptance, '显示标题');
  const spec = {
    openapi: '3.0.3',
    paths: {
      '/products/{id}': {
        get: {
          operationId: 'read',
          parameters: [{ in: 'query', name: 'search', required: true }],
          responses: {
            '200': { content: { 'application/json': { schema: { $ref: '#/components/schemas/Product' } } } },
          },
        },
      },
    },
    components: {
      schemas: {
        Product: {
          type: 'object',
          required: ['id'],
          properties: { id: { type: 'integer' }, label: { type: 'string' } },
        },
      },
    },
  };
  const r = await run('contract', { value: JSON.stringify(spec) });
  const text = await output(r, 'api-client.ts');
  assert.match(text, /Missing query parameter/);
  assert.match(text, /encodeURIComponent/);
  const parsed = ts.transpileModule(text, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
    reportDiagnostics: true,
  });
  assert.equal(parsed.diagnostics?.length, 0);
});

test('the optional dependency gate binds its evidence to the current index and rejects unresolved high risk', async (t) => {
  const { root, engine, id, run } = await fixture(t);
  const git = (...args: string[]) => execFileSync('git', ['-C', root, ...args], { windowsHide: true });
  git('init', '--quiet');
  await fs.writeFile(
    join(root, 'package.json'),
    JSON.stringify({ name: 'demo', dependencies: { alpha: '1.0.0' } }),
  );
  await fs.writeFile(
    join(root, 'package-lock.json'),
    JSON.stringify({
      lockfileVersion: 3,
      packages: { 'node_modules/alpha': { version: '1.0.0', license: 'MIT' } },
    }),
  );
  git('add', 'package.json', 'package-lock.json');
  const settings = engine.settings(id);
  settings.gate = true;
  settings.blockHigh = true;
  const command = 'git commit -m "sample"';
  assert.match(await engine.checkCommit(id, root, command), /依赖/);
  let problem = false;
  intercept(t, (url) =>
    url.pathname.endsWith('querybatch')
      ? { results: [problem ? { vulns: [{ id: 'GHSA-fixture' }] } : {}] }
      : { database_specific: { severity: 'HIGH' } },
  );
  const ok = await run('packages', { online: true, target: '.' });
  assert.equal(ok.audit?.complete, true, ok.text);
  assert.ok(ok.audit?.stage);
  await run('review', { scope: 'staged' });
  assert.equal(await engine.checkCommit(id, root, command), '');
  await fs.appendFile(join(root, 'package.json'), '\n');
  git('add', 'package.json');
  assert.match(await engine.checkCommit(id, root, command), /依赖/);
  problem = true;
  const high = await run('packages', { online: true, target: '.' });
  assert.equal(high.audit?.high, 1);
  assert.match(await engine.checkCommit(id, root, command), /高风险/);
  settings.gate = false;
  assert.equal(await engine.checkCommit(id, root, command), '');
});
