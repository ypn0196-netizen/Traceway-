import { address, errorText, scrub } from '../src/shared/privacy';
import { stackFrames } from '../src/shared/stack';
import type { Crumb, Frame } from '../src/shared/model';

type Bag = Record<string, unknown>;
const active = '__traceway_active_1';
const wire = 'traceway:observation:1';
const probe = 'traceway:inspect:1';
const stop = 'traceway:stop:1';
const maxBytes = 4096;
function uid() {
  return 'event-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
}
function eventData(message: unknown) {
  if (message instanceof Error) return message.name + ': ' + message.message;
  if (typeof message === 'string' || typeof message === 'number') return String(message);
  return '[对象]';
}
function keysOnly(body: unknown) {
  if (typeof body !== 'string' || body.length > maxBytes) return;
  try {
    const json = JSON.parse(body);
    if (!Array.isArray(json) && json && typeof json === 'object')
      return Object.keys(json)
        .filter(
          (s) => /^[A-Za-z_]\w{0,48}$/.test(s) && !/secret|token|cookie|password|key|authorization/i.test(s),
        )
        .slice(0, 16);
  } catch {
    /* Non-JSON request bodies are never collected. */
  }
}
async function failureMessage(response: Response): Promise<string> {
  const len = Number(response.headers.get('content-length'));
  const type = response.headers.get('content-type')?.split(';')[0]?.trim() || '';
  if (
    !/^(?:application\/json|application\/[\w.+-]+\+json)$/i.test(type) ||
    !Number.isSafeInteger(len) ||
    len < 1 ||
    len > maxBytes
  )
    return '';
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  let timer = 0;
  try {
    reader = response.clone().body?.getReader();
    if (!reader) return '';
    const read = async () => {
      let n = 0;
      const buf = new Uint8Array(maxBytes);
      while (true) {
        const part = await reader!.read();
        if (part.done) break;
        if (n + part.value.byteLength > maxBytes) return '';
        buf.set(part.value, n);
        n += part.value.byteLength;
      }
      return errorText(JSON.parse(new TextDecoder().decode(buf.subarray(0, n))));
    };
    return await Promise.race([
      read(),
      new Promise<string>((resolve) => {
        timer = window.setTimeout(() => resolve(''), 420);
      }),
    ]);
  } catch {
    return '';
  } finally {
    clearTimeout(timer);
    void reader?.cancel().catch(() => {});
  }
}
function sourceFor(element: Element): Frame | undefined {
  let current: Element | null = element;
  for (let i = 0; i < 12 && current; i++, current = current.parentElement) {
    const source = current.getAttribute('data-source-loc') || current.getAttribute('data-source') || '';
    const tagged = source && stackFrames(source)[0];
    if (tagged) return tagged;
    const obj = current as unknown as Bag;
    const key = Object.keys(obj).find(
      (k) => k.startsWith('__reactFiber$') || k.startsWith('__reactInternalInstance$'),
    );
    let node = key ? (obj[key] as Bag) : undefined;
    for (let n = 0; node && n < 24; n++, node = (node._debugOwner || node.return) as Bag) {
      const ref = node._debugSource as
        | { fileName?: string; lineNumber?: number; columnNumber?: number }
        | undefined;
      if (ref?.fileName && ref.lineNumber)
        return { file: ref.fileName, line: ref.lineNumber, column: ref.columnNumber };
      const stack = (node._debugStack as Error | undefined)?.stack;
      if (stack && stackFrames(stack)[0]) return stackFrames(stack)[0];
    }
    const vue = obj.__vueParentComponent as { type?: { __file?: string; name?: string } } | undefined;
    if (vue?.type?.__file) return { file: vue.type.__file, line: 1, fn: 'Vue 组件文件（未提供行号）' };
  }
}
function install() {
  const global = window as unknown as Bag;
  if (global[active]) return;
  global[active] = true;
  let running = true;
  let interaction = '';
  const crumbs: Crumb[] = [];
  const listeners = new AbortController();
  const options = { signal: listeners.signal, capture: true };
  const post = window.postMessage.bind(window);
  function add(kind: Crumb['kind'], label: string) {
    crumbs.push({ kind, at: Date.now(), label: scrub(label, 128) });
    if (crumbs.length > 10) crumbs.shift();
  }
  function context() {
    return {
      uid: uid(),
      capturedAt: Date.now(),
      page: address(location.href),
      crumbs: crumbs.slice(),
      interaction,
    };
  }
  function emit(event: Bag) {
    if (!running) return;
    try {
      post({ type: wire, event }, location.origin);
    } catch {
      /* Do not change application behavior. */
    }
  }
  function reportError(kind: string, message: string, stack?: string) {
    emit({ ...context(), kind, message: scrub(message), frames: stackFrames(stack || '') });
  }
  add('navigation', location.pathname);
  window.addEventListener(
    'click',
    (ev) => {
      if (!(ev.target instanceof Element) || ev.target.closest('traceway-marker')) return;
      const el = ev.target.closest('button,a,label,[role=button],[data-testid]') ?? ev.target;
      const text =
        /^(BUTTON|A)$/.test(el.tagName) && !el.closest('[contenteditable]')
          ? el.textContent?.trim().slice(0, 36)
          : '';
      const label =
        el.getAttribute('data-testid') ||
        el.getAttribute('aria-label') ||
        el.id ||
        text ||
        el.tagName.toLowerCase();
      interaction = uid();
      add('click', label);
    },
    options,
  );
  const push = history.pushState,
    replace = history.replaceState;
  function navigate() {
    add('navigation', location.pathname);
  }
  const nextPush: History['pushState'] = function (...args) {
    push.apply(history, args);
    navigate();
  };
  const nextReplace: History['replaceState'] = function (...args) {
    replace.apply(history, args);
    navigate();
  };
  history.pushState = nextPush;
  history.replaceState = nextReplace;
  window.addEventListener('popstate', navigate, options);
  window.addEventListener(
    'error',
    (ev) => {
      if (ev.target instanceof Element) {
        const url = address(ev.target.getAttribute('src') || ev.target.getAttribute('href'), document.baseURI);
        if (url) emit({ ...context(), kind: 'resource', url, message: '资源加载失败 · ' + url });
      } else {
        const fallback = ev.filename && ev.lineno ? ev.filename + ':' + ev.lineno + ':' + ev.colno : '';
        reportError('exception', ev.message || '页面运行异常', ev.error?.stack || fallback);
      }
    },
    options,
  );
  window.addEventListener(
    'unhandledrejection',
    (ev) => {
      reportError('exception', eventData(ev.reason), ev.reason instanceof Error ? ev.reason.stack : undefined);
    },
    options,
  );
  const originalError = console.error;
  const watchConsole: typeof console.error = function (...args: unknown[]) {
    try {
      reportError(
        'console',
        args.map(eventData).join(' '),
        args.find((x): x is Error => x instanceof Error)?.stack || new Error().stack,
      );
    } catch {}
    return Reflect.apply(originalError, console, args);
  };
  console.error = watchConsole;
  function requestInfo(raw: string, method: string, body: unknown, stack?: string) {
    const url = address(raw, document.baseURI);
    if (!url) return;
    return {
      ...context(),
      url,
      method: method.toUpperCase(),
      fields: keysOnly(body),
      frames: stackFrames(stack || ''),
      start: performance.now(),
    };
  }
  type Start = ReturnType<typeof requestInfo>;
  function finish(info: Start, status: number, response?: Response, trace?: string, message = '') {
    if (!info || !running) return;
    const duration = Math.max(0, Math.round(performance.now() - info.start));
    const failure = status === 0 || status >= 400;
    const slow = !failure && duration >= 3500;
    const event = {
      ...info,
      duration,
      status,
      trace: trace?.slice(0, 96),
      kind: slow ? 'slow' : 'request',
      ok: !failure && !slow,
    };
    add('request', info.method + ' ' + new URL(info.url, document.baseURI).pathname + ' · ' + status);
    if (!failure && !slow) {
      emit({
        uid: info.uid,
        capturedAt: info.capturedAt,
        method: info.method,
        page: info.page,
        url: info.url,
        status,
        duration,
        ok: true,
        kind: 'request',
      });
    } else if (response && failure) {
      void failureMessage(response).then((message) => emit({ ...event, message: message || 'HTTP ' + status }));
    } else emit({ ...event, message: scrub(message || (status ? 'HTTP ' + status : '网络连接失败')) });
  }
  const fetchOriginal = window.fetch;
  const watchedFetch: typeof fetch = async function (input, init) {
    let info: Start;
    try {
      info = requestInfo(
        input instanceof Request ? input.url : String(input),
        init?.method ?? (input instanceof Request ? input.method : 'GET'),
        init?.body,
        new Error().stack,
      );
    } catch {
      /* A failed observation must never interrupt a request. */
    }
    try {
      const response = await Reflect.apply(fetchOriginal, window, [input, init]);
      try {
        if (response.type !== 'opaque' && response.type !== 'opaqueredirect')
          finish(
            info,
            response.status,
            response,
            response.headers.get('x-request-id') || response.headers.get('x-trace-id') || undefined,
          );
      } catch {}
      return response;
    } catch (err) {
      try {
        if ((err as Error)?.name !== 'AbortError') finish(info, 0, undefined, undefined, eventData(err));
      } catch {}
      throw err;
    }
  };
  window.fetch = watchedFetch;
  const proto = XMLHttpRequest.prototype;
  const originalOpen = proto.open,
    originalSend = proto.send;
  const requests = new WeakMap<XMLHttpRequest, { method: string; url: string }>();
  const watchOpen = function (this: XMLHttpRequest, method: string, url: string | URL, ...rest: unknown[]) {
    Reflect.apply(originalOpen, this, [method, url, ...rest]);
    requests.set(this, { method, url: String(url) });
  } as typeof originalOpen;
  const watchSend: typeof originalSend = function (this: XMLHttpRequest, body) {
    try {
      const req = requests.get(this);
      if (req) {
        const info = requestInfo(req.url, req.method, body, new Error().stack);
        let aborted = false;
        const abort = () => {
          aborted = true;
        };
        this.addEventListener('abort', abort, { once: true });
        this.addEventListener(
          'loadend',
          () => {
            this.removeEventListener('abort', abort);
            if (aborted || !running) return;
            let message = '',
              trace: string | undefined;
            try {
              trace = this.getResponseHeader('x-request-id') || undefined;
              const size = Number(this.getResponseHeader('content-length'));
              if (
                this.status >= 400 &&
                size > 0 &&
                size <= maxBytes &&
                this.getResponseHeader('content-type')?.includes('json')
              ) {
                if (this.responseType === 'json') message = errorText(this.response);
                else if (!this.responseType || this.responseType === 'text')
                  message = errorText(JSON.parse(this.responseText.slice(0, maxBytes)));
              }
            } catch {}
            try {
              finish(info, this.status, undefined, trace, message);
            } catch {}
          },
          { once: true },
        );
      }
    } catch {}
    return Reflect.apply(originalSend, this, [body]);
  };
  proto.open = watchOpen;
  proto.send = watchSend;
  window.addEventListener(
    probe,
    () => {
      const el = document.querySelector('[data-traceway-pick]');
      if (!el) return;
      const frame = sourceFor(el);
      if (frame) el.setAttribute('data-traceway-ref', JSON.stringify(frame));
    },
    options,
  );
  window.addEventListener(
    stop,
    () => {
      running = false;
      listeners.abort();
      if (window.fetch === watchedFetch) window.fetch = fetchOriginal;
      if (console.error === watchConsole) console.error = originalError;
      if (history.pushState === nextPush) history.pushState = push;
      if (history.replaceState === nextReplace) history.replaceState = replace;
      if (proto.open === watchOpen) proto.open = originalOpen;
      if (proto.send === watchSend) proto.send = originalSend;
      delete global[active];
    },
    { once: true },
  );
}
install();
