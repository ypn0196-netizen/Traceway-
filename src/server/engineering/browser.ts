import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { existsSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { validate, InputError } from '../input';
import { loopback } from './connectors';
import { discoverTarget, safeText, scriptExec, safeEnv, stopChild } from './local';
import type { JobContext } from './types';
import type { Browser, Page } from 'playwright-core';
export function parseSteps(source: string) {
  const rows = source
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  validate(rows.length <= 24, '一次走查最多 24 步。');
  return rows.map((line) => {
    const match = /^(点击|出现|包含|输入|等待|截图|click|expect|fill|wait|shot)\s+(.+)$/i.exec(line);
    validate(match, '无法识别步骤，请使用“点击 按钮名”“出现 文字”或“输入 标签 = 值”。');
    const cmd = match[1]!.toLowerCase(),
      arg = match[2]!.trim();
    validate(arg.length <= 320, '请缩短单步文字。');
    const type = /^(点击|click)$/.test(cmd)
      ? 'click'
      : /^(输入|fill)$/.test(cmd)
        ? 'fill'
        : /^(等待|wait)$/.test(cmd)
          ? 'wait'
          : /^(截图|shot)$/.test(cmd)
            ? 'shot'
            : 'expect';
    if (type === 'fill')
      validate(
        /^.{1,100}\s*=\s*.+$/.test(arg) && !/(密码|密钥|password|token|secret|credential|验证码)/i.test(arg),
        '仅可填写普通测试值，格式为“输入 标签 = 测试值”。',
      );
    if (type === 'wait') validate(/^\d+$/.test(arg) && Number(arg) <= 4000, '等待时长为 0 至 4000 毫秒。');
    return { type, arg };
  });
}
export async function journey(c: JobContext) {
  const f = c.fields;
  const r = c.report;
  const url = await loopback(String(f.url || ''), [17940, 17941, c.service.port]);
  const steps = parseSteps(String(f.steps || ''));
  let browser: Browser | undefined, server: ReturnType<typeof spawn> | undefined;
  let serverLog = '',
    screens = 0;
  const rows: string[][] = [],
    errors: string[] = [];
  const localRequire = createRequire(import.meta.url);
  const entry = path.join(c.service.assets, 'vendor', 'playwright-core', 'index.js');
  const { chromium } = localRequire(
    existsSync(entry) ? entry : 'playwright-core',
  ) as typeof import('playwright-core');
  async function testUrl() {
    try {
      const response = await fetch(url, {
        method: 'HEAD',
        redirect: 'manual',
        signal: AbortSignal.timeout(1000),
      });
      await response.body?.cancel();
      return true;
    } catch {
      return false;
    }
  }
  const signal = AbortSignal.any([c.signal, AbortSignal.timeout(180000)]);
  const cancel = () => {
    void browser?.close().catch(() => {});
    if (server) void stopChild(server);
  };
  signal.throwIfAborted();
  signal.addEventListener('abort', cancel, { once: true });
  let blocked = 0;
  try {
    if (f.launch === true) {
      validate(c.target?.devServer && c.target.signature === f.signature, '启动脚本缺失或已变化，请刷新。');
      validate(!(await testUrl()), '目标端口已有服务。请取消勾选启动脚本，或换用空闲端口。');
      const verified = await discoverTarget(c.root, c.target.path);
      validate(
        verified.signature === f.signature && verified.devServer === c.target.devServer,
        '启动脚本在确认后已改变，请再次核对。',
      );
      signal.throwIfAborted();
      const cmd = scriptExec(verified, c.target.devServer);
      server = spawn(cmd.exe, cmd.args, {
        cwd: c.dir,
        shell: false,
        detached: process.platform !== 'win32',
        env: { ...safeEnv(), PORT: url.port, HOST: '127.0.0.1', BROWSER: 'none' },
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      server.on('error', (e) => {
        serverLog = e.message;
      });
      for (const p of [server.stdout, server.stderr])
        p?.on('data', (buf) => {
          serverLog = (serverLog + buf).slice(-850);
        });
      c.progress('等待本机测试服务启动…');
      let ready = false;
      const until = Date.now() + 26000;
      while (Date.now() < until && !signal.aborted && server.exitCode === null && server.signalCode === null) {
        if (await testUrl()) {
          ready = true;
          break;
        }
        await delay(370, undefined, { signal });
      }
      validate(ready, '启动超时或脚本退出，请核对实际端口。' + safeText(serverLog, 400));
    }
    c.progress('启动独立无头浏览器…');
    for (const channel of ['msedge', 'chrome', undefined]) {
      signal.throwIfAborted();
      try {
        browser = await chromium.launch({
          channel,
          headless: true,
          timeout: 11000,
          env: safeEnv() as Record<string, string>,
        });
        break;
      } catch {}
    }
    validate(browser, '未能启动系统 Edge 或 Chrome，请检查本机浏览器是否可用。');
    const widths = f.mobile === true ? [1366, 390] : [1366];
    const shot = async (page: Page, title: string) => {
      if (screens >= 8) return;
      const buf = await page.screenshot({
        type: 'png',
        animations: 'disabled',
        timeout: 7000,
        mask: [
          page.locator(
            'input[type=password],input[autocomplete=current-password],input[autocomplete=one-time-code]',
          ),
        ],
      });
      if (buf.length < 6500000) await c.file('screen-' + ++screens + '.png', title, buf);
    };
    for (const width of widths) {
      signal.throwIfAborted();
      const context = await browser.newContext({
        viewport: { width, height: width < 500 ? 844 : 840 },
        acceptDownloads: false,
        serviceWorkers: 'block',
      });
      const allowed = (u: URL) => u.origin === url.origin && !u.username && !u.password;
      await context.route('**/*', async (route) => {
        try {
          const u = new URL(route.request().url());
          if (
            signal.aborted ||
            !allowed(u) ||
            (!['GET', 'HEAD', 'OPTIONS'].includes(route.request().method()) && f.forms !== true)
          ) {
            blocked++;
            return await route.abort();
          }
          // A browser may follow a redirect without re-entering the route handler.
          // Inspect each Location first and never follow it in the API client.
          const response = await route.fetch({ maxRedirects: 0, timeout: 13000 });
          try {
            const dest = response.headers().location;
            if (dest && response.status() >= 300 && response.status() < 400 && !allowed(new URL(dest, u))) {
              blocked++;
              return await route.abort();
            }
            await route.fulfill({ response });
          } finally {
            await response.dispose();
          }
        } catch {
          if (!signal.aborted) errors.push('测试站点有资源无法加载。');
          await route.abort().catch(() => {});
        }
      });
      await context.routeWebSocket('**/*', (ws) => ws.close());
      const page = await context.newPage();
      page.setDefaultTimeout(6500);
      page.setDefaultNavigationTimeout(13000);
      context.on('page', (p) => {
        if (p !== page) void p.close().catch(() => {});
      });
      page.on('pageerror', (e) => errors.push(safeText(e.message, 240)));
      page.on('response', (response) => {
        if (response.status() >= 400 && !response.url().includes('favicon.ico'))
          errors.push('HTTP ' + response.status() + ' ' + safeText(new URL(response.url()).pathname, 160));
      });
      page.on('dialog', (dialog) => void dialog.dismiss().catch(() => {}));
      let label = '打开页面';
      try {
        const response = await page.goto(url.href, { waitUntil: 'domcontentloaded' });
        validate(response?.ok(), '页面未成功加载。');
        rows.push([String(width), '打开页面', String(response!.status())]);
        for (const step of steps) {
          signal.throwIfAborted();
          const arg = step.arg;
          label = step.type === 'fill' ? '填写样例值' : arg;
          c.progress(width + ' px · ' + label);
          if (step.type === 'wait') await delay(Number(arg), undefined, { signal });
          else if (step.type === 'shot') await shot(page, width + ' · ' + arg);
          else if (step.type === 'click') {
            const button = page.getByRole('button', { name: arg, exact: true });
            if (await button.count()) await button.click();
            else await page.getByText(arg, { exact: true }).click();
          } else if (step.type === 'fill') {
            const pos = arg.indexOf('='),
              name = arg.slice(0, pos).trim(),
              input = page
                .getByLabel(name, { exact: true })
                .or(page.getByPlaceholder(name, { exact: true }))
                .first();
            const type = await input.getAttribute('type');
            const attributes = await input.evaluate((el) =>
              ['autocomplete', 'id', 'name', 'type', 'placeholder', 'aria-label']
                .map((key) => el.getAttribute(key) || '')
                .join(' '),
            );
            validate(
              !['password', 'file', 'hidden'].includes(type || '') &&
                !/password|passcode|one-time-code|secret|token|credential|验证码|密码|密钥/i.test(attributes),
              '不填写敏感字段。',
            );
            await input.fill(arg.slice(pos + 1).trim());
          } else await page.getByText(arg, { exact: false }).first().waitFor({ state: 'visible' });
          rows.push([String(width), label, '完成']);
        }
        await page.waitForTimeout(180);
        const overflow = await page.evaluate(() =>
          Math.max(0, document.documentElement.scrollWidth - window.innerWidth),
        );
        rows.push([String(width), '横向溢出', overflow + ' px']);
        if (overflow > 2) errors.push(width + ' px 宽度下页面横向溢出 ' + overflow + ' px。');
        await shot(page, width + ' px · 完成');
      } catch (e) {
        if (signal.aborted) throw e;
        const why = safeText((e as Error).message, 320);
        rows.push([String(width), label, '失败']);
        errors.push(width + ' px · ' + label + ' · ' + why);
        await shot(page, width + ' px · 失败').catch(() => {});
      } finally {
        await context.close().catch(() => {});
      }
    }
    if (blocked) errors.push('已阻止 ' + blocked + ' 次跨站或未许可的写请求，请核对页面完整性。');
    r.table = { headers: ['宽度', '操作', '结果'], rows };
    r.metrics = [
      { label: '视口', value: String(widths.length) },
      { label: '截图', value: String(screens) },
      { label: '异常', value: String(errors.length) },
    ];
    r.text = [
      url.origin + url.pathname,
      errors.length ? '请核对下列异常。' : '指定路径和布局检查完成，视觉细节仍需对照截图。',
      ...[...new Set(errors)].slice(0, 15),
    ].join('\n');
    r.status = errors.length ? 'attention' : 'done';
  } catch (e) {
    throw new InputError(
      signal.aborted && !c.signal.aborted
        ? '本次走查超过 180 秒，已停止浏览器和测试服务。'
        : safeText((e as Error).message, 600),
    );
  } finally {
    signal.removeEventListener('abort', cancel);
    await browser?.close().catch(() => {});
    if (server) await stopChild(server);
  }
}
