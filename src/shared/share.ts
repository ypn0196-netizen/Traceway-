import { plainWords, type Requirement } from './discovery';

function html(value: string) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}
function say(text: string) {
  return html(plainWords(text.trim()));
}
// Static, self-contained review document. No external resources or executable code.
export function reviewHtml(doc: Requirement) {
  const c = doc.content;
  const checks = c.checks
    .split(/\n|；/)
    .map((s) => s.trim().replace(/^[-*•]\s*/, ''))
    .filter(Boolean);
  const title = html(c.title);
  const tag = doc.confirmed === doc.version ? '已确认' : '讨论稿 · 待确认';
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>${title} · ${html(doc.id)}</title><style>
*{box-sizing:border-box}body{margin:0;background:#f0f4f5;color:#182b36;font:15px/1.85 'Segoe UI','PingFang SC','Microsoft YaHei',sans-serif}
main{background:white;max-width:910px;margin:32px auto;border-radius:18px;border:1px solid #d8e0e3;box-shadow:0 6px 28px #1635430c;padding:clamp(22px,5vw,64px)}
header,footer,section{overflow-wrap:anywhere}header{position:relative;border-top:5px solid #10796c;padding-top:22px}
.top,footer{display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;align-items:center;font-size:12px;color:#576878}
.top b{letter-spacing:.1em;color:#0b7467}.tag{background:#e7f5f1;color:#096558;padding:3px 10px;border-radius:5px}
h1{font-size:clamp(23px,4vw,34px);line-height:1.45;margin:24px 0 16px;letter-spacing:-.02em}h2{font-size:17px;margin:0 0 8px;display:flex;gap:12px;align-items:baseline}
h2 span,.num{font:12px/1.5 Consolas,monospace;color:#10796c;font-weight:600}p{margin:0;white-space:pre-wrap;color:#364b59}
.summary{padding:18px 21px;border-radius:9px;background:#f0f8f5;color:#14574d;border:1px solid #cfe7df;font-size:16px}
section{border-top:1px solid #e2e9ec;padding:21px 0}header+section,.pair section{border:0}
.pair{display:grid;grid-template-columns:1fr 1fr;gap:30px;padding-block:8px}
.check{display:flex;gap:11px;align-items:start;cursor:pointer;background:#f7f9fa;padding:10px 14px;margin-top:7px;border-radius:6px;color:#2c4351}
input{accent-color:#10796c;margin:6px 0 0;width:16px;height:16px;flex:none}.check:has(:checked){background:#eff8f5;color:#0d6459}
.job{display:grid;grid-template-columns:32px 1fr;gap:8px;padding:13px 0}.job+.job{border-top:1px dashed #dae4e8}
.job b{font-size:15px}.job p{font-size:14px;margin-top:5px}.job .num{font-size:14px;line-height:2}
footer{border-top:1px solid #e2e9ec;padding-top:16px}small{color:#687c87}strong{color:#167063;font-weight:600;margin-right:8px}
@media(max-width:640px){main{margin:0;border:0;border-radius:0}.pair{grid-template-columns:1fr;gap:0}.pair section{padding-block:12px}}
@page{size:A4;margin:15mm}@media print{body{background:white;font-size:11pt}main{margin:0;padding:0;border:0;box-shadow:none}section,.job,.check,header{break-inside:avoid}h2{break-after:avoid}.pair{display:grid;grid-template-columns:1fr 1fr}.noprint{display:none}*{print-color-adjust:exact}}
</style></head><body><main><header><div class="top"><b>TRACEWAY　需求评审</b><span>${html(doc.id)}　v${doc.version}　<span class="tag">${tag}</span></span></div>
<h1>${title}</h1><p class="summary">${say(c.plain)}</p></header>
<div class="pair"><section><h2><span>01</span>谁会使用</h2><p>${say(c.people)}</p></section><section><h2><span>02</span>现在有什么困难</h2><p>${say(c.pain)}</p></section></div>
<section><h2><span>03</span>做完会有什么变化</h2><p>${say(c.result)}</p></section>
<section><h2><span>04</span>一起检查结果</h2>${checks.map((x) => '<label class="check"><input type="checkbox"><span>' + say(x) + '</span></label>').join('')}
<small class="noprint">勾选仅用于本次核对，刷新后不会保存。可从浏览器打印为 PDF。</small></section>
<section><h2><span>05</span>范围与限制</h2><p>${say(c.limits)}</p></section>
<section><h2><span>06</span>分成哪些任务</h2>${c.slices
    .map(
      (s, i) =>
        '<div class="job"><span class="num">' +
        String(i + 1).padStart(2, '0') +
        '</span><div><b>' +
        say(s.title) +
        '</b>' +
        (say(s.title) === say(s.goal) ? '' : '<p>' + say(s.goal) + '</p>') +
        '<p><strong>通过条件</strong>' +
        say(s.acceptance) +
        '</p></div></div>',
    )
    .join('')}</section>
${c.questions ? '<section><h2><span>07</span>还要问清什么</h2><p>' + say(c.questions) + '</p></section>' : ''}
<footer><span>寻迹 · Traceway</span><span>${html(doc.id)} / v${doc.version} · ${new Date(doc.updated).toLocaleDateString('zh-CN')}</span></footer></main></body></html>`;
}
