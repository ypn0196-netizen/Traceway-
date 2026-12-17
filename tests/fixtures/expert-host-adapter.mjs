// This test module is copied to its own profile by tests/experts-host.mjs.
import { writeFileSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { apply as install, EngineeringHost } from '../dsh-plugin-traceway/core.mjs';
const model = (id) => ({ id, provider: 'tw-offline', name: id, context: { contextWindow: 64000 } });
export const name = 'tw-check';
export const inject = ['llm', 'tools'];
export function apply(ctx) {
  const progress = { finished: false, concurrent: 0, routes: [], roles: [], started: false };
  const snapshot = () => writeFileSync(reportPath, JSON.stringify(progress, null, 2));
  let active = 0;
  const adapter = {
    providerInfo(id) {
      return { id, name: 'Offline integration test' };
    },
    providerRetryPolicy() {
      return undefined;
    },
    imageRequestPricing() {
      return undefined;
    },
    async listModels() {
      return [model('local-a'), model('local-b')];
    },
    async resolveModel(_provider, id) {
      return model(typeof id === 'string' ? id : 'local-a');
    },
    async prepareCall(_provider, id) {
      return { model: model(id), stream: (args) => this.stream(args) };
    },
    async *stream(o) {
      const text = o.messages
        .flatMap((m) => m.content || [])
        .filter((x) => x.type === 'text')
        .map((x) => x.text)
        .join('\n');
      const role = /寻迹专家小组 · .+? \[(\w+)\]/.exec(text)?.[1] || 'unknown';
      const returned = o.messages.some((m) => m.role === 'tool');
      active++;
      progress.concurrent = Math.max(active, progress.concurrent);
      if (!returned) progress.roles.push(role);
      if (role === 'final')
        progress.finalHasHandoff = text.includes('result-critic') && text.includes('result-author');
      snapshot();
      try {
        await delay(160);
        if (!returned && ['editor', 'developer'].includes(role)) {
          const id = 'tc_' + randomUUID().slice(0, 8),
            name = 'write',
            args = JSON.stringify({
              file_path: role === 'editor' ? 'prohibited.txt' : 'new-code.ts',
              content: 'export const result = 42;\n',
            });
          yield { type: 'block-start', index: 0, blockType: 'tool-call' };
          yield { type: 'tool-call-delta', index: 0, id, name, argumentsDelta: args };
          yield { type: 'block-end', index: 0, block: { type: 'tool-call', id, name, arguments: args } };
          yield { type: 'usage', usage: { inputTokens: 5, outputTokens: 2 } };
          yield { type: 'finish', reason: { kind: 'tool-calls' } };
          return;
        }
        const answer = 'result-' + role;
        yield { type: 'block-start', index: 0, blockType: 'text' };
        yield { type: 'text-delta', index: 0, text: answer };
        yield { type: 'block-end', index: 0, block: { type: 'text', text: answer } };
        yield { type: 'usage', usage: { inputTokens: 9, outputTokens: 3, cacheReadTokens: 4 } };
        yield { type: 'finish', reason: { kind: 'stop' } };
      } finally {
        active--;
      }
    },
  };
  ctx.llm.registerAdapter(['tw-offline'], adapter);
  const svc = install(ctx, { root: projectRoot, port: 0 });
  // The disposable template is the shipped noninteractive Web profile. Attach
  // desktop's engineering listener directly; no test endpoints are registered.
    svc.engine.host?.dispose();
    svc.engine.host = new EngineeringHost(svc, ctx);
  ctx.on(
    'tools/result',
    (exec, result) => {
      if (exec.name !== 'write') return;
      if (exec.arguments.file_path === 'prohibited.txt') progress.editorDenied = result.isError === true;
      if (exec.arguments.file_path === 'new-code.ts') progress.developerWrote = result.isError !== true;
      snapshot();
    },
    { global: true },
  );
  ctx.on(
    'session/event',
    (_s, e) => {
      if (e.type === 'request/context') {
        progress.routes.push(e.data.provider + '/' + e.data.model);
        snapshot();
      }
    },
    { global: true },
  );
  async function test() {
    progress.started = true;
    snapshot();
    for (let i = 0; i < 160; i++) {
      if (
        svc.port &&
        svc.defaultProject !== 'playground' &&
        svc.options.channel.info().connected &&
        svc.engine.host.canGuard &&
        svc.engine.host.canRoute
      )
        break;
      await delay(100);
    }
    progress.capabilities = {
      port: !!svc.port,
      connected: svc.options.channel.info().connected,
      guard: svc.engine.host.canGuard,
      router: svc.engine.host.canRoute,
    };
    snapshot();
    const id = svc.defaultProject;
    const enrolled = await svc.link.manage({ action: 'register', path: projectRoot, confirm: true });
    if (id !== enrolled.project) throw Error('Fixture project mismatch');
    const before = ctx.get('agentDefaultModel').currentSelection();
    await svc.engine.configure(id, {
      action: 'settings',
      routing: true,
      light: 'tw-offline/local-a',
      strong: 'tw-offline/local-b',
    });
    const run = async (fields) => {
      const r = await svc.engine.start(id, 'teamwork', fields, randomUUID());
      for (let i = 0; i < 550 && r.status === 'running'; i++) await delay(80);
      return r;
    };
    for (const mode of ['writing', 'development']) {
      const fields = {
        goal: mode === 'writing' ? '写一份项目使用指南' : '开发一个返回数字的示例',
        target: '.',
        paths: 'source.md',
        mode,
      };
      const p = await run(fields);
      if (!p.version || p.status !== 'done') throw Error('Preview: ' + p.text.slice(0, 220));
      const r = await run({ ...fields, dispatch: true, planHash: p.version });
      progress[mode] = {
        status: r.status,
        sessions: new Set(r.options?.map((v) => v.session).filter(Boolean)).size,
        steps: r.options?.map((v) => [v.label, v.status, v.summary.slice(0, 175)]),
        files: r.files.map((v) => v.name),
        text: r.text.slice(0, 320),
      };
      if (mode === 'development' && r.status === 'done') {
        const dir = r.options.find((v) => v.directory)?.directory;
        progress.developerWrote =
          !!dir &&
          existsSync(join(dir, 'new-code.ts')) &&
          readFileSync(join(dir, 'new-code.ts'), 'utf8').includes('42');
      }
      snapshot();
    }
    const after = ctx.get('agentDefaultModel').currentSelection();
    progress.defaultUnchanged = before.provider === after.provider && before.model === after.model;
    progress.modelA = progress.routes.includes('tw-offline/local-a');
    progress.modelB = progress.routes.includes('tw-offline/local-b');
    progress.usage = (await svc.engine.state(id)).activity;
  }
  const timer = setTimeout(
    () =>
      test().then(
        () => {
          progress.finished = true;
          snapshot();
        },
        (e) => {
          progress.error = String(e.message).slice(0, 220);
          progress.finished = true;
          snapshot();
        },
      ),
    1200,
  );
  ctx.effect(() => () => clearTimeout(timer));
}
export default { name, inject, apply };
