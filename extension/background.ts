import { address, safeFile, scrub } from '../src/shared/privacy';
import { kinds, type Frame } from '../src/shared/model';
import { endpoint, matchesFor, pageSite, settings, type Recent, type Settings, type Target } from './config';

interface Queued {
  project: string;
  port: number;
  event: Record<string, unknown>;
  site: string;
}
let inQueue = Promise.resolve();
let lastRetry = 0;
const counts = new Map<string, { start: number; n: number }>();
const ui = chrome.runtime.getURL('popup.html');

async function request(port: number, key: string, data: unknown, project?: string) {
  const url = endpoint(port) + '/api/' + key + (project ? '?project=' + encodeURIComponent(project) : '');
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
    signal: AbortSignal.timeout(5000),
    redirect: 'error',
  });
  const result = await res.json();
  if (!res.ok) throw new Error(result.error || '请求失败');
  return result;
}
function onlySafe(raw: Record<string, any>, site: string) {
  if (!raw || !kinds.includes(raw.kind)) throw Error('无效的现场信息');
  const page = pageSite(raw.page) === site ? address(raw.page) : site + '/';
  const basic = {
    kind: raw.kind,
    page,
    url: address(raw.url, page),
    uid: scrub(raw.uid, 90),
    method: scrub(raw.method, 12),
    capturedAt: Number(raw.capturedAt) || Date.now(),
    status: Number(raw.status) || 0,
    duration: Number(raw.duration) || 0,
    ok: raw.ok === true,
  };
  if (basic.ok) return basic;
  return {
    ...basic,
    message: scrub(raw.message),
    interaction: scrub(raw.interaction, 96),
    trace: scrub(raw.trace, 96),
    element: scrub(raw.element, 140),
    layout: scrub(raw.layout, 500),
    related: typeof raw.related === 'string' && /^TW-\d+$/.test(raw.related) ? raw.related : undefined,
    expected: scrub(raw.expected, 480),
    fields: Array.isArray(raw.fields)
      ? raw.fields.slice(0, 16).filter((v: unknown) => typeof v === 'string' && /^[A-Za-z_]\w{0,47}$/.test(v))
      : [],
    frames: Array.isArray(raw.frames)
      ? raw.frames.slice(0, 12).flatMap((f: Frame) =>
          typeof f?.file === 'string'
            ? [
                {
                  file: safeFile(f.file),
                  line: Number(f.line),
                  column: Number(f.column),
                  fn: scrub(f.fn, 80),
                },
              ]
            : [],
        )
      : [],
    crumbs: Array.isArray(raw.crumbs)
      ? raw.crumbs
          .slice(-10)
          .map((c: any) => ({ at: Number(c?.at), kind: scrub(c?.kind, 20), label: scrub(c?.label, 128) }))
      : [],
  };
}
async function updateBadge(recent: Recent[], queue: Queued[]) {
  await chrome.action.setBadgeBackgroundColor({ color: queue.length ? '#e8ad60' : '#60ddbf' });
  await chrome.action.setBadgeText({ text: queue.length ? '!' : recent.length ? String(recent.length) : '' });
}
function serial<T>(work: () => Promise<T>) {
  const p = inQueue.then(work);
  inQueue = p.then(
    () => {},
    () => {},
  );
  return p;
}
async function local() {
  const data = await chrome.storage.session.get(['queue', 'recent']);
  return { queue: (data.queue || []) as Queued[], recent: (data.recent || []) as Recent[] };
}
async function deliver(item: Queued, store: Awaited<ReturnType<typeof local>>) {
  const result = await request(item.port, 'observe', item.event, item.project);
  if (result.id) {
    const title = String(item.event.message || item.event.url || item.event.kind).slice(0, 115);
    const fresh: Recent = { id: result.id, project: item.project, title, site: item.site, at: Date.now() };
    store.recent = [
      fresh,
      ...store.recent.filter((e) => e.id !== fresh.id || e.project !== fresh.project || e.site !== fresh.site),
    ].slice(0, 16);
  }
  return result;
}
async function retry(port: number, force = false) {
  if (!force && Date.now() - lastRetry < 10000) return;
  lastRetry = Date.now();
  return serial(async () => {
    const store = await local();
    const left: Queued[] = [];
    for (const item of store.queue) {
      if (item.port !== port) {
        left.push(item);
        continue;
      }
      try {
        await deliver(item, store);
      } catch {
        left.push(item);
      }
    }
    store.queue = left;
    await chrome.storage.session.set(store);
    await updateBadge(store.recent, left);
  });
}
async function register(config: Settings) {
  const matches = [...new Set(Object.keys(config.sites).map(matchesFor))];
  const current = (await chrome.scripting.getRegisteredContentScripts({ ids: ['traceway-relay'] })).length;
  if (!matches.length) {
    if (current) await chrome.scripting.unregisterContentScripts({ ids: ['traceway-relay'] });
    return;
  }
  const script: chrome.scripting.RegisteredContentScript = {
    id: 'traceway-relay',
    matches,
    js: ['relay.js'],
    runAt: 'document_start',
    persistAcrossSessions: true,
  };
  if (current) await chrome.scripting.updateContentScripts([script]);
  else await chrome.scripting.registerContentScripts([script]);
}
async function panel(msg: any) {
  const config = await settings();
  if (msg.op === 'status') {
    let targets: { projects: Target[]; project: string } | undefined;
    try {
      targets = await request(config.port, 'targets', {});
      await retry(config.port, true);
    } catch {
      /* Keep offline controls available. */
    }
    const store = await local();
    return {
      config,
      connected: !!targets,
      projects: targets?.projects || [],
      current: targets?.project || '',
      recent: store.recent,
      waiting: store.queue.length,
    };
  }
  if (msg.op === 'port') {
    const port = Number(msg.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('请输入有效的本机端口');
    if (port !== config.port) {
      const next = { port, project: '', sites: {} };
      await register(next);
      await chrome.storage.local.set({ settings: next });
    }
    return { ok: true };
  }
  if (msg.op === 'configure') {
    const site = pageSite(msg.site);
    const tab = await chrome.tabs.get(msg.tab);
    if (!site || pageSite(tab.url) !== site || site === endpoint(config.port))
      throw Error('请在需要排查的网页上开启');
    if (msg.project) {
      if (!(await chrome.permissions.contains({ origins: [matchesFor(site)] })))
        throw Error('未获得此网站的权限');
      config.sites[site] = msg.project;
      config.project = msg.project;
    } else delete config.sites[site];
    await register(config);
    await chrome.storage.local.set({ settings: config });
    if (msg.project) {
      await chrome.scripting.executeScript({ target: { tabId: msg.tab }, files: ['relay.js'] });
      await chrome.tabs.sendMessage(msg.tab, { op: 'activate' });
    } else if (
      !Object.keys(config.sites).some((s) => matchesFor(s) === matchesFor(site)) &&
      !site.startsWith('http://127.0.0.1:')
    ) {
      await chrome.permissions.remove({ origins: [matchesFor(site)] }).catch(() => false);
    }
    return { ok: true };
  }
  if (msg.op === 'mark') return chrome.tabs.sendMessage(msg.tab, { op: 'mark' });
  if (msg.op === 'dismiss') {
    await serial(async () => {
      const store = await local();
      store.recent = store.recent.filter((r) => r.site !== msg.site);
      await chrome.storage.session.set(store);
      await updateBadge(store.recent, store.queue);
    });
    return { ok: true };
  }
}
async function handle(msg: any, sender: chrome.runtime.MessageSender) {
  if (sender.url === ui || sender.url?.startsWith(ui + '?')) return panel(msg);
  const site = pageSite(sender.url);
  if (!site || sender.frameId !== 0 || sender.tab?.id === undefined) throw Error('请选择普通网页');
  const cfg = await settings(),
    project = cfg.sites[site];
  if (!project || project !== msg.project || site === endpoint(cfg.port)) throw Error('当前网站未启用采集');
  if (msg.op === 'attach' || msg.op === 'coverage') {
    if (msg.op === 'attach') {
      await chrome.scripting.executeScript({
        target: { tabId: sender.tab.id, ...(sender.documentId ? { documentIds: [sender.documentId] } : {}) },
        files: ['traceway-probe.js'],
        injectImmediately: true,
        world: 'MAIN' as chrome.scripting.ExecutionWorld,
      });
    }
    const page = pageSite(msg.page) === site ? address(msg.page) : site + '/';
    void request(cfg.port, 'coverage', { page }, project)
      .then(() => retry(cfg.port))
      .catch(() => {});
    return { ok: true };
  }
  if (msg.op === 'handoff') {
    const { recent } = await local();
    const ticket = recent.find((t) => t.id === msg.ticket && t.site === site && t.project === project);
    if (!ticket?.id) throw Error('当前标记尚未保存');
    const params = new URLSearchParams({ p: project, i: ticket.id, ask: '1' });
    await chrome.tabs.create({ url: endpoint(cfg.port) + '/#' + params.toString() });
    return { ok: true };
  }
  if (msg.op !== 'observe') throw Error('不支持的操作');
  const recent = counts.get(site);
  if (!recent || Date.now() - recent.start > 10000) counts.set(site, { start: Date.now(), n: 1 });
  else if (++recent.n > 140) return { ok: false, error: '页面事件过于频繁，已暂缓采集' };
  const event = onlySafe(msg.event, site);
  if (event.ok) {
    await request(cfg.port, 'observe', event, project).catch(() => {});
    return { ok: true };
  }
  const item: Queued = { event, site, port: cfg.port, project };
  return serial(async () => {
    const store = await local();
    let result;
    try {
      result = await deliver(item, store);
    } catch {
      store.queue = [...store.queue, item].slice(-48);
    }
    await chrome.storage.session.set(store);
    await updateBadge(store.recent, store.queue);
    return { ok: !!result, id: result?.id, waiting: !result };
  });
}
chrome.runtime.onMessage.addListener((msg, sender, respond) => {
  void handle(msg, sender)
    .then(respond)
    .catch((err) => respond({ ok: false, error: err instanceof Error ? err.message : '连接失败' }));
  return true;
});
