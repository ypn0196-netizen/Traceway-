import { chromium } from 'playwright-core';
import { readFile, mkdir } from 'node:fs/promises';
// Rasterize the same vector mark for MV3's fixed-size toolbar and management icons.
const browser = await chromium.launch({ channel: process.env.TRACEWAY_BROWSER || 'chrome', headless: true });
try {
  const svg = await readFile('src/ui/mark.svg', 'utf8');
  await mkdir('extension/icons', { recursive: true });
  for (const size of [16, 32, 48, 128]) {
    const page = await browser.newPage({ viewport: { width: size, height: size } });
    await page.setContent(
      '<style>body{margin:0;display:grid;place-items:center;background:transparent}svg{width:100%;height:100%}</style>' +
        svg,
    );
    await page.screenshot({ path: 'extension/icons/' + size + '.png', omitBackground: true });
    await page.close();
  }
} finally {
  await browser.close();
}
