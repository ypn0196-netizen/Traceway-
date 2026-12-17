import { address, scrub } from '../src/shared/privacy';
import { type Settings, settings } from './config';
import type { Frame } from '../src/shared/model';

function beginMark(
  send: (data: unknown) => Promise<{ ok: boolean; id?: string; waiting?: boolean; error?: string }>,
  project: string,
  recent?: { id: string; title: string; page: string; at: number },
) {
  const marker = document.createElement('traceway-marker');
  marker.style.cssText =
    'all:initial;position:fixed;inset:0;z-index:2147483647;pointer-events:none;display:block';
  const root = marker.attachShadow({ mode: 'closed' });
  root.innerHTML = `<style>
    *{box-sizing:border-box} #rect{position:fixed;pointer-events:none;border:2px solid #51e0bc;background:#46d5ac1a;border-radius:5px;box-shadow:0 0 0 2px #14201e66}
    .panel,#hint{background:#14191f;color:#e4f1ef;box-shadow:0 12px 50px #0006;position:fixed;border:1px solid #34414a;border-radius:12px;font:13px/1.6 system-ui,'Microsoft YaHei',sans-serif}
    #hint{top:18px;left:50%;transform:translateX(-50%);max-width:94vw;padding:8px 15px;white-space:nowrap}
    b{color:#62e1c3;font-size:14px}.panel{pointer-events:auto;right:18px;bottom:18px;width:min(340px,calc(100vw - 36px));display:grid;gap:12px;padding:17px;max-height:90vh;overflow:auto}
    [hidden]{display:none!important}label{display:grid;gap:4px}button,input,textarea{font:inherit;color:inherit;background:#101419;border:1px solid #34414a;border-radius:7px;padding:7px 10px}
    textarea{min-height:75px;resize:vertical}button{cursor:pointer}button[type=submit]{background:#62e1c3;color:#0d2922;font-weight:600}
    .bar{display:flex;align-items:center;justify-content:space-between;gap:9px}small{color:#aab9c6;overflow-wrap:anywhere}
    </style>
    <div id="rect" hidden></div><div id="hint"><b>Traceway</b>　点击目标元素 · Esc 退出</div>
    <form class="panel" hidden>
      <div class="bar"><b>记录页面问题</b><button aria-label="关闭" type="button">取消</button></div>
      <small id="where"></small>
      <label>实际情况<textarea name="message" required maxlength="900" placeholder="这里有什么问题？"></textarea></label>
      <label>预期效果<input name="expected" maxlength="400" placeholder="应该怎样显示或响应？" /></label>
      <label id="link" hidden style="display:flex;align-items:center;gap:8px;font-size:12px"><input type="checkbox" name="link"/><span></span></label>
      <div class="bar"><button type="submit">保存标记</button><button type="submit" value="ask">保存并交给 AI ↗</button></div>
      <small id="result" role="status"></small>
    </form>`;
  document.documentElement.append(marker);
  if (recent) {
    const link = root.querySelector<HTMLElement>('#link')!;
    link.hidden = false;
    link.querySelector('span')!.textContent = '一并关联 ' + recent.id + ' · ' + recent.title.slice(0, 48);
  }
  const panel = root.querySelector('form')!,
    outline = root.querySelector<HTMLElement>('#rect')!,
    hint = root.querySelector<HTMLElement>('#hint')!,
    where = root.querySelector<HTMLElement>('#where')!;
  const signal = new AbortController();
  const opts = { signal: signal.signal, capture: true };
  const close = () => {
    signal.abort();
    marker.remove();
  };
  const point = (el: Element) => {
    const r = el.getBoundingClientRect();
    outline.hidden = false;
    Object.assign(outline.style, {
      left: r.x + 'px',
      top: r.y + 'px',
      width: r.width + 'px',
      height: r.height + 'px',
    });
  };
  let element = '',
    layout = '',
    selected: Element | undefined,
    frame: Frame | undefined;
  const reposition = () => {
    if (selected?.isConnected) point(selected);
  };
  window.addEventListener('scroll', reposition, opts);
  window.addEventListener('resize', reposition, opts);
  window.addEventListener(
    'pointermove',
    (e) => {
      if (panel.hidden && e.target instanceof Element && e.target !== marker) point(e.target);
    },
    opts,
  );
  window.addEventListener(
    'click',
    (e) => {
      if (!panel.hidden || !(e.target instanceof Element) || e.target === marker) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      const el = e.target;
      point(el);
      selected = el;
      const r = el.getBoundingClientRect(),
        css = getComputedStyle(el);
      const parent = el.parentElement;
      layout = [
        '视口 ' + innerWidth + '×' + innerHeight + ' CSS px',
        '元素 ' +
          Math.round(r.width) +
          '×' +
          Math.round(r.height) +
          '，左上角 ' +
          Math.round(r.x) +
          ',' +
          Math.round(r.y),
        parent ? '父元素 ' + parent.tagName.toLowerCase() + ' · ' + getComputedStyle(parent).display : '',
        'display ' + css.display + ' · position ' + css.position + ' · overflow ' + css.overflow,
        'padding ' +
          css.padding +
          ' · margin ' +
          css.margin +
          ' · 字号 ' +
          css.fontSize +
          ' · 行高 ' +
          css.lineHeight,
        el.scrollWidth > el.clientWidth + 1
          ? '内容宽度超出容器 ' + (el.scrollWidth - el.clientWidth) + 'px'
          : '',
        el.scrollHeight > el.clientHeight + 1
          ? '内容高度超出容器 ' + (el.scrollHeight - el.clientHeight) + 'px'
          : '',
      ]
        .filter(Boolean)
        .join('\n');
      const testId = el.getAttribute('data-testid');
      element = scrub(
        el.tagName.toLowerCase() + (testId ? '[data-testid="' + testId + '"]' : el.id ? '#' + el.id : ''),
      );
      el.setAttribute('data-traceway-pick', '');
      try {
        window.dispatchEvent(new Event('traceway:inspect:1'));
        frame = JSON.parse(el.getAttribute('data-traceway-ref') || 'null') || undefined;
      } catch {
        /* Element location is optional. */
      } finally {
        el.removeAttribute('data-traceway-pick');
        el.removeAttribute('data-traceway-ref');
      }
      where.textContent = element + (frame?.file ? ' · ' + frame.file + ':' + frame.line : ' · 未找到源码标记');
      panel.hidden = false;
      hint.hidden = true;
      panel.querySelector('textarea')!.focus();
    },
    opts,
  );
  window.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Escape') {
        e.stopImmediatePropagation();
        close();
      }
    },
    opts,
  );
  panel.querySelector('button')!.onclick = close;
  panel.onsubmit = async (e) => {
    e.preventDefault();
    const data = new FormData(panel);
    const status = root.querySelector<HTMLElement>('#result')!;
    const buttons = [...panel.querySelectorAll<HTMLButtonElement>('button[type=submit]')];
    const handoff = (e.submitter as HTMLButtonElement | null)?.value === 'ask';
    for (const button of buttons) button.disabled = true;
    try {
      const result = await send({
        uid: 'mark-' + Date.now(),
        kind: 'feedback',
        message: scrub(data.get('message')),
        expected: scrub(data.get('expected')),
        layout,
        related: data.has('link') ? recent?.id : undefined,
        element,
        frames: frame ? [frame] : [],
        page: address(location.href),
      });
      if (!result.ok && !result.waiting) throw Error(result.error || '保存失败，请重试');
      status.textContent = result.waiting ? '服务离线，已暂存在本次浏览器会话。' : '已保存到问题收件箱';
      if (handoff && result.id) await chrome.runtime.sendMessage({ op: 'handoff', project, ticket: result.id });
      setTimeout(close, 1200);
    } catch (err) {
      status.textContent = (err as Error).message;
      for (const button of buttons) button.disabled = false;
    }
  };
  return close;
}

async function relay() {
  const win = window as unknown as Record<string, unknown>;
  if (win.__traceway_relay) return;
  win.__traceway_relay = true;
  let bound = '',
    timer = 0;
  let cancel: (() => void) | undefined;
  let last: { id: string; title: string; at: number; page: string } | undefined;
  const capture = async (event: any) => {
    const target = bound;
    const result = await chrome.runtime.sendMessage({ op: 'observe', event, project: target });
    if (bound === target && result?.id && event.kind !== 'feedback')
      last = {
        id: result.id,
        title: scrub(event.message || event.url, 120),
        at: Date.now(),
        page: address(event.page),
      };
    return result;
  };
  const stop = () => {
    last = undefined;
    bound = '';
    clearInterval(timer);
    cancel?.();
    window.dispatchEvent(new Event('traceway:stop:1'));
  };
  async function setup(config: Settings) {
    const next = config.sites[location.origin];
    if (!next || next !== bound) stop();
    if (!next || bound) return;
    bound = next;
    const response = await chrome.runtime
      .sendMessage({ op: 'attach', project: next, page: address(location.href) })
      .catch(() => null);
    if (!response?.ok || bound !== next) {
      if (bound === next) stop();
      return;
    }
    const heartbeat = () =>
      chrome.runtime
        .sendMessage({ op: 'coverage', page: address(location.href), project: bound })
        .catch(() => {});
    timer = window.setInterval(() => {
      if (bound && chrome.runtime.id) void heartbeat();
      else stop();
    }, 24000);
  }
  window.addEventListener('message', (e) => {
    if (
      !bound ||
      e.origin !== location.origin ||
      e.source !== window ||
      e.data?.type !== 'traceway:observation:1' ||
      !e.data.event
    )
      return;
    if (chrome.runtime.id) void capture(e.data.event).catch(() => {});
    else stop();
  });
  chrome.runtime.onMessage.addListener((msg, _sender, respond) => {
    if (msg?.op === 'mark') {
      if (bound) {
        cancel?.();
        cancel = beginMark(
          capture,
          bound,
          last && last.page === address(location.href) && Date.now() - last.at < 120000 ? last : undefined,
        );
      }
      respond({ ok: !!bound });
    }
    if (msg?.op === 'activate') {
      void settings()
        .then(setup)
        .then(() => respond({ ok: !!bound }));
      return true;
    }
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.settings?.newValue) void setup(changes.settings.newValue);
  });
  await setup(await settings());
}
void relay();
