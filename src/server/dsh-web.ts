import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Traceway } from './service';
import { InputError, object, validate } from './input';

async function flowBody(req: IncomingMessage) {
  validate(
    req.headers['content-type']?.split(';')[0]?.trim() === 'application/json',
    '请提交 JSON 编排。',
    415,
  );
  const parts: Buffer[] = [];
  let bytes = 0;
  for await (const part of req) {
    bytes += part.length;
    validate(bytes <= 144 * 1024, '流程内容过长，请精简节点任务。', 413);
    parts.push(part);
  }
  try {
    return object(JSON.parse(Buffer.concat(parts).toString('utf8')));
  } catch {
    throw new InputError('编排内容格式错误。');
  }
}

type Peer = { principal?: { kind?: string } };
export interface WebOwner {
  register(route: {
    kind: 'exact' | 'prefix';
    path: string;
    handler: (req: IncomingMessage, res: ServerResponse, peer?: Peer) => Promise<void>;
  }): () => void;
}
// This route is registered on the authenticated DSH origin and is intentionally not a reverse proxy.
// References and live state are keyed by the DSH conversation, never by a client-supplied project.
export function registerCompanion(web: WebOwner, service: Traceway, desktop = false) {
  const release = web.register({
    kind: 'exact',
    path: '/traceway/companion',
    async handler(req, res, peer) {
      const reply = (data: unknown, status = 200) => {
        res.writeHead(status, {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
          'Cross-Origin-Resource-Policy': 'same-origin',
        });
        res.end(JSON.stringify(data));
      };
      try {
        validate(peer?.principal?.kind === 'owner', '此入口仅供 DSH 本机所有者使用。', 403);
        validate(
          !req.headers['sec-fetch-site'] || req.headers['sec-fetch-site'] === 'same-origin',
          '请从 DSH 当前会话打开。',
          403,
        );
        validate(service.link && service.port, '寻迹尚未连接本地服务，请检查端口。', 503);
        const params = new URL(req.url || '/', 'http://local').searchParams;
        const session = params.get('session');
        validate(session && session.length <= 180, '会话编号无效。');
        if (params.has('canvas')) {
          if (req.method === 'GET' && params.has('delivery')) {
            const run = params.get('delivery');
            validate(run && /^[a-f0-9-]{36}$/.test(run), '交付记录编号无效。');
            return reply(await service.canvas.delivery(session, run));
          }
          if (req.method === 'GET')
            return reply(await service.canvas.view(session, undefined, params.has('models')));
          const action = req.headers['x-traceway-action'];
          const origin = req.headers.origin;
          const sameOrigin = desktop
            ? origin === 'dsh-app://app'
            : origin === 'http://' + req.headers.host || origin === 'https://' + req.headers.host;
          // The desktop bridge validates dsh-app://app before proxying and removes
          // both browser provenance headers. It still forwards our UI-only headers.
          // The owner check and rejection of an explicit foreign origin apply in both modes.
          validate(
            req.method === 'POST' &&
              typeof action === 'string' &&
              ['launch-plan', 'dismiss-plan', 'stop-activity', 'save-flow'].includes(action) &&
              req.headers['x-traceway-ui'] === '1' &&
              (origin !== undefined ? sameOrigin : desktop || req.headers['sec-fetch-site'] === 'same-origin'),
            '请在原 DSH 会话的画布中核对操作。',
            403,
          );
          if (action === 'save-flow') {
            const body = await flowBody(req);
            validate(
              typeof body.project === 'string' && typeof body.expected === 'string',
              '缺少会话项目与版本。',
            );
            return reply({
              ok: true,
              plan: await service.canvas.saveFlow(session, body.flow, body.expected, body.project),
            });
          }
          return reply(await service.canvas.act(session, action, params.get('id') || ''));
        }
        if (req.method === 'GET' && desktop && params.has('turnSeq')) {
          const seq = Number(params.get('turnSeq'));
          validate(Number.isSafeInteger(seq) && seq > 0, '轮次编号无效。');
          return reply(service.engine.turnStatus(session, seq));
        }
        if (req.method === 'GET' && params.has('link'))
          return reply({ url: service.url + '/#session=' + encodeURIComponent(session) });
        if (req.method === 'GET' && params.get('from'))
          return reply(await service.link.excerpt(session, params.get('from')!));
        if (req.method === 'GET') return reply(await service.link.dock(session));
        validate(
          req.method === 'POST' && req.headers['x-traceway-action'] === 'consume',
          '不支持的操作。',
          405,
        );
        const id = params.get('id');
        validate(id && id.length <= 100, '没有选中草稿');
        service.link.consume(session, id);
        return reply({ ok: true });
      } catch (err) {
        return err instanceof InputError
          ? reply({ error: err.message }, err.status)
          : reply({ error: '会话资料暂时无法读取。' }, 503);
      }
    },
  });
  // Desktop forwards its own dsh-app://app requests through the authenticated
  // host. Never expose an arbitrary upstream URL or forward desktop credentials.
  let releasePanel: (() => void) | undefined;
  try {
    if (desktop) {
      releasePanel = web.register({
        kind: 'prefix',
        path: '/traceway/workbench',
        async handler(req, res, peer) {
          if (
            peer?.principal?.kind !== 'owner' ||
            (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin') ||
            (req.headers.origin && req.headers.origin !== 'dsh-app://app') ||
            (req.method === 'POST' && req.headers['x-traceway-panel'] !== '1')
          ) {
            res.writeHead(403, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
            res.end(JSON.stringify({ error: '请在 DSH 客户端中打开寻迹。' }));
            return;
          }
          await service.serveDesktop(req, res);
        },
      });
    }
  } catch (err) {
    release();
    throw err;
  }
  if (service.link) service.link.companion = true;
  return () => {
    if (service.link) service.link.companion = false;
    releasePanel?.();
    release();
  };
}
