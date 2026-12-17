import { chromium } from 'playwright-core';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Traceway } from '../dist/core.mjs';

await mkdir('.run/visual', { recursive: true });
const docs = process.argv.includes('--docs');
const s = await new Traceway({ port: 0, home: await mkdtemp(resolve('.run/ui-')) }).start();
let browser;
try {
  browser = await chromium.launch({ channel: process.env.TRACEWAY_BROWSER || 'chrome', headless: true });
  const page = await browser.newPage({
    viewport: { width: 1440, height: 940 },
    locale: 'zh-CN',
    reducedMotion: 'reduce',
    deviceScaleFactor: docs ? 1.5 : 1,
  });
  page.on('pageerror', (e) => console.log('Page error', e.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') console.log('Browser', msg.text());
  });
  page.setDefaultTimeout(6500);
  const capture = async (name, w, h) => {
    await page.setViewportSize({ width: w, height: h });
    await page.screenshot({ path: '.run/visual/' + name + '.png' });
    const title = { main: '收件箱', map: '问题地图', verify: '复测', detail: '手机详情', light: '浅色模式' }[
      name
    ];
    if (docs && title) await page.screenshot({ path: 'docs/' + title + '.png' });
    console.log(
      name,
      await page.evaluate(() =>
        [
          ...document.querySelectorAll(
            '.shell, .queue, .detail-bar, .inspector, .inspect-inner, .detail-tabs, .path, .editor',
          ),
        ]
          .filter((x) => x.clientWidth && x.scrollWidth > x.clientWidth + 1)
          .map((x) => x.className + ': ' + x.scrollWidth + '/' + x.clientWidth),
      ),
    );
  };
  await page.goto(s.url + '/#view=inbox');
  await page.locator('.highlight').first().waitFor();
  await capture('main', 1440, 940);
  await page.keyboard.press('g');
  await page.locator('.map-node').first().waitFor();
  await capture('map', 1440, 940);
  await page.keyboard.press('g');
  await page.locator('.highlight').first().waitFor();
  await capture('laptop', 1280, 760);
  await capture('narrow', 1060, 900);
  await capture('tablet', 820, 940);
  await capture('phones', 390, 844);
  await page.locator('.ticket').first().click();
  await capture('detail', 390, 844);
  await page.getByRole('button', { name: '现场回放' }).click();
  await capture('replay', 1440, 900);
  await page.getByRole('button', { name: '定位分析' }).click();
  await page.locator('.highlight').first().waitFor();
  await page.getByLabel('浅色模式').click();
  await capture('light', 1440, 930);
  await page.getByLabel('深色模式').click();
  const press = async (name) => page.getByRole('button', { name, exact: true }).first().click();
  await press('开始处理');
  await press('开始验证');
  await press('运行修复版演练');
  await press('提交支付');
  await press('查看复测结果');
  await page.locator('.verify-signal.passed').waitFor();
  await page.locator('.toast').waitFor({ state: 'hidden' });
  await capture('verify', 1440, 1020);
} finally {
  await browser?.close();
  await s.stop();
}
