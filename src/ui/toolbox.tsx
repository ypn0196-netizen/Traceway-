import { useEffect, useState } from 'react';
import {
  ArrowLeftRight,
  Braces,
  CalendarClock,
  CaseSensitive,
  Code2,
  Columns2,
  Copy,
  Download,
  Eraser,
  Fingerprint,
  GitCompare,
  Hash,
  Link2,
  Palette,
  RotateCcw,
  ScanLine,
  Search,
  ShieldCheck,
  Sparkles,
  Table2,
} from 'lucide-react';
import { type ProjectTools } from './ai-compose';
import { api, copy, download, FormError, readable, useAction } from './common';
import { utility, toolNames, type Utility, type Output } from '../shared/utilities';
import './toolbox.css';
const catalog: Record<Utility, [typeof Braces, string, string, string?, string?, string?]> = {
  json: [
    Braces,
    '校验并美化或压缩 JSON',
    '{"order":1086,"amount":12850,"items":["T恤","外套"]}',
    '',
    '格式化',
    '压缩',
  ],
  structure: [
    GitCompare,
    '按字段路径对比数据，忽略对象字段顺序',
    '{"order":1086,"price":{"amount":128.5}}',
    '{"order":1086,"price":{"amount":12850,"unit":"分"}}',
  ],
  diff: [
    Columns2,
    '逐行对比两段文本',
    'const amount = order.total;\nsubmit(amount);',
    'const amount = Math.round(order.total * 100);\nsubmit(amount);',
  ],
  url: [Link2, '查看协议、路径和重复的查询参数', 'https://shop.example/orders?name=杯子&tag=a&tag=b#delivery'],
  encoding: [Code2, '对 URL 组件编码或还原', '订单 1086 / 付款', '', '编码', '解码'],
  base64: [CaseSensitive, 'UTF-8 文本与 Base64 互转', '你好，Traceway 👋', '', '编码', '解码'],
  time: [CalendarClock, '秒、毫秒、ISO 日期和本地时间互转', String(Date.now())],
  csv: [
    Table2,
    '表格文本和对象数组互转，保留 CSV 中的字符串',
    '编号,商品,数量\n001,"茶, 杯",2\n002,外套,1',
    '',
    'CSV → JSON',
    'JSON → CSV',
  ],
  uuid: [Fingerprint, '生成 UUID v4，数量 1 到 100', '5'],
  color: [Palette, 'HEX、RGB 和 HSL 互转预览', '#61dfc0'],
  redact: [
    ShieldCheck,
    '清理常见的敏感字段与 URL 参数，提交前仍需人工检查',
    'Error: checkout\n    at submit (http://localhost:3000/cart.ts?debug=true:12:9)\nemail=example@example.com',
  ],
  digest: [Hash, '计算当前文本的 SHA-256 摘要', 'Traceway'],
};
export function Toolbox({ board, toast, compose, issue }: ProjectTools) {
  const [tool, pick] = useState<Utility>('json'),
    [reverse, swap] = useState(false);
  const [raw, type] = useState(''),
    [right, write] = useState(''),
    [query, filter] = useState('');
  const [output, put] = useState<Output>({ text: '' }),
    [problem, fail] = useState('');
  const { busy, error, run } = useAction();
  const [Icon, desc, sample, other, a, b] = catalog[tool];
  const both = tool === 'diff' || tool === 'structure';
  const reset = () => {
    type('');
    write('');
    swap(false);
    fail('');
    put({ text: '' });
  };
  const calculate = async (s: string, y: string, rev: boolean) => utility(tool, s, y, rev);
  useEffect(() => {
    let active = true;
    put({ text: '' });
    fail('');
    if (!raw.trim() && !right.trim() && tool !== 'uuid') return;
    const timer = setTimeout(
      () =>
        void calculate(raw, right, reverse)
          .then((out) => {
            if (active) put(out);
          })
          .catch((e) => {
            if (active) fail(readable(e));
          }),
      125,
    );
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [raw, right, reverse, tool]);
  const transfer = () =>
    compose({
      goal:
        (both
          ? '请结合这份差异分析影响范围，并给出可核验的建议。'
          : '请根据下面的结果分析问题，说明可能原因和下一步。') +
        '\n\n' +
        toolNames[tool] +
        ' · 本地工具输出\n' +
        output.text.slice(0, 1950),
      strategy: 'ask',
    });
  return (
    <div className="toolbox">
      <aside className="tool-catalog">
        <div className="query">
          <Search />
          <input
            aria-label="搜索开发工具"
            type="search"
            value={query}
            onChange={(e) => filter(e.target.value)}
            placeholder="查找开发工具"
          />
        </div>
        <div>
          {(Object.keys(catalog) as Utility[])
            .filter((k) =>
              (toolNames[k] + ' ' + catalog[k][1] + ' ' + k).toLowerCase().includes(query.toLowerCase()),
            )
            .map((k) => {
              const Item = catalog[k][0];
              return (
                <button
                  key={k}
                  aria-current={tool === k}
                  onClick={() => {
                    if (tool !== k) {
                      reset();
                      pick(k);
                    }
                  }}
                >
                  <Item />
                  {toolNames[k]}
                </button>
              );
            })}
        </div>
      </aside>
      <main className="scroll-page tool-desk">
        <div className="desk-head">
          <div>
            <h2>
              <Icon />
              {toolNames[tool]}
            </h2>
            <p>{desc}</p>
          </div>
          <span className="spacer" />
          <small>
            <ShieldCheck />
            仅在当前页面计算
          </small>
        </div>
        <div className="tool-options">
          {a && b && (
            <div className="segments">
              <button aria-pressed={!reverse} onClick={() => swap(false)}>
                {a}
              </button>
              <button aria-pressed={reverse} onClick={() => swap(true)}>
                {b}
              </button>
            </div>
          )}
          <span className="spacer" />
          {tool === 'time' && <button onClick={() => type(String(Date.now()))}>现在</button>}
          {tool === 'uuid' && (
            <button
              onClick={() =>
                utility(tool, raw)
                  .then(put)
                  .catch((e) => fail(readable(e)))
              }
            >
              <RotateCcw />
              重新生成
            </button>
          )}
          <button
            onClick={() => {
              type(tool === 'time' ? String(Date.now()) : sample);
              write(other || '');
              swap(false);
            }}
          >
            填入示例
          </button>
          <button onClick={reset}>
            <Eraser />
            清空
          </button>
        </div>
        <div className={'text-editors' + (both ? ' two' : '')}>
          <label>
            <span>
              {both ? '原内容' : tool === 'uuid' ? '生成数量' : '输入'}
              <small>{raw.length} 字符</small>
            </span>
            <textarea
              aria-label="工具输入"
              spellCheck={false}
              value={raw}
              maxLength={140000}
              onChange={(e) => type(e.target.value)}
              placeholder={tool === 'uuid' ? '默认 1 个' : '把内容放在这里，或点击「填入示例」…'}
            />
          </label>
          {both && (
            <label>
              <span>
                新内容<small>{right.length} 字符</small>
              </span>
              <textarea
                aria-label="对比内容"
                spellCheck={false}
                value={right}
                maxLength={140000}
                onChange={(e) => write(e.target.value)}
                placeholder="粘贴要对比的内容…"
              />
            </label>
          )}
        </div>
        <div className="desk-results">
          <div className="line-title">
            <h3>处理结果</h3>
            <small>{output.summary || ''}</small>
            {tool === 'color' && output.text && (
              <i style={{ background: output.text.split('\n')[0] }} className="color-sample" />
            )}
            <span className="spacer" />
            {b && tool !== 'json' && (
              <button
                className="text-subtle"
                disabled={!output.text}
                onClick={() => {
                  type(output.text);
                  swap(!reverse);
                }}
              >
                <ArrowLeftRight />
                反向
              </button>
            )}
            <button
              className="icon"
              aria-label="复制工具结果"
              title="复制结果"
              disabled={!output.text}
              onClick={() => copy(output.text, toast)}
            >
              <Copy />
            </button>
            <button
              className="icon"
              aria-label="下载工具结果"
              title="下载"
              disabled={!output.text}
              onClick={() => download(output.text, 'Traceway-' + tool + (tool === 'json' ? '.json' : '.txt'))}
            >
              <Download />
            </button>
          </div>
          <FormError error={problem || error} />
          <pre>
            {output.lines
              ? output.lines.map((l, i) => (
                  <div className={'diff-' + l.type} key={i}>
                    {l.type === 'add' ? '+ ' : l.type === 'remove' ? '− ' : '  '}
                    {l.value || ' '}
                  </div>
                ))
              : output.text || (!problem ? '结果将在这里显示。' : '')}
          </pre>
        </div>
        <div className="tool-options send-result">
          <small>
            {output.text.length > 1950
              ? '交给 AI 只带入前 1950 字。请先检查内容。'
              : '只有主动交接后，结果才会进入项目记录或 AI 上下文。'}
          </small>
          <span className="spacer" />
          {tool === 'redact' && (
            <button
              disabled={!output.text || busy}
              onClick={() =>
                run(async () => {
                  const r = await api<{ id: string }>(
                    'import',
                    { project: board.project.id },
                    { text: output.text.slice(0, 26000) },
                  );
                  issue(r.id);
                })
              }
            >
              <ScanLine />
              导入诊断
            </button>
          )}
          <button className="primary" disabled={!output.text} onClick={transfer}>
            <Sparkles />
            交给 AI
          </button>
        </div>
      </main>
    </div>
  );
}
