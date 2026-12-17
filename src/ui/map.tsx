import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  FileCode2,
  Focus,
  Globe,
  Search,
  ShieldQuestion,
  Undo2,
  Waypoints,
  X,
} from 'lucide-react';
import { kindNames, type Summary } from '../shared/model';
import { Priority } from './common';
import { groupEntries, mapData, nodeHeight, pageKey, sourceKey, type Cluster } from './map-data';
import './map.css';

type Mode = 'page' | 'file';
type Pick = { kind: Mode; key: string };
function ClusterNode({
  group,
  side,
  faded,
  picked,
  focus,
  hover,
}: {
  group: Cluster;
  side: Mode;
  faded: boolean;
  picked: boolean;
  focus: () => void;
  hover: (on: boolean) => void;
}) {
  const Icon = group.unknown ? ShieldQuestion : side === 'page' ? Globe : FileCode2;
  const desc =
    side === 'page'
      ? group.key.replace(/^https?:\/\//, '').split('/')[0]
      : group.key.split('/').slice(0, -1).join('/');
  return (
    <button
      className={'map-node cluster ' + side + (faded ? ' dim' : '') + (group.unknown ? ' unknown' : '')}
      aria-pressed={picked}
      style={{ top: group.y - nodeHeight / 2 }}
      onClick={focus}
      title={group.key || group.label}
      onMouseEnter={() => hover(true)}
      onMouseLeave={() => hover(false)}
      onFocus={() => hover(true)}
      onBlur={() => hover(false)}
    >
      <span className="cluster-icon">
        <Icon />
      </span>
      <span className="node-body">
        <b>{group.label}</b>
        <small>{desc || (group.unknown ? '缺少定位信息' : '项目根目录')}</small>
      </span>
      <span className="group-number">{group.indexes.length}</span>
    </button>
  );
}

const batch = 12;
export function ProblemMap({
  entries,
  open,
  back,
}: {
  entries: Summary[];
  open: (id: string) => void;
  back: () => void;
}) {
  const [by, group] = useState<Mode>('file'),
    [scope, limit] = useState('active');
  const [q, search] = useState('');
  const [focus, pin] = useState<Pick>(),
    [hover, highlight] = useState<Pick | number>();
  const [current, page] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const [width, measure] = useState(1050);
  useEffect(() => {
    const el = box.current!;
    const observe = new ResizeObserver(() => measure(el.clientWidth));
    observe.observe(el);
    measure(el.clientWidth);
    return () => observe.disconnect();
  }, []);
  const filtered = useMemo(
    () =>
      entries.filter((e) => {
        if (scope !== 'all' && ['muted', 'resolved'].includes(e.state)) return false;
        if (scope === 'high' && !['P0', 'P1'].includes(e.level)) return false;
        if (focus && (focus.kind === 'page' ? pageKey(e) : sourceKey(e)) !== focus.key) return false;
        return [e.title, e.message, e.file, e.id, e.page, e.status, e.owner]
          .join(' ')
          .toLowerCase()
          .includes(q.trim().toLowerCase());
      }),
    [entries, scope, q, focus],
  );
  const batches = Math.max(1, Math.ceil(filtered.length / batch)),
    pos = Math.min(current, batches - 1);
  const data = useMemo(
    () => mapData(groupEntries(filtered, by).slice(pos * batch, (pos + 1) * batch)),
    [filtered, by, pos],
  );
  const hoverRows =
    typeof hover === 'number'
      ? [hover]
      : hover
        ? data.rows.map((r, i) => (r[hover.kind].key === hover.key ? i : -1)).filter((i) => i >= 0)
        : [];
  const dim = (indexes: number[]) => !!hoverRows.length && !indexes.some((i) => hoverRows.includes(i));
  const pages = new Set(filtered.map(pageKey).filter(Boolean)).size,
    sources = new Set(filtered.map(sourceKey).filter(Boolean)).size;
  const widthPx = Math.max(width, 870),
    side = Math.min(265, Math.floor(widthPx * 0.205)),
    center = Math.min(360, Math.floor(widthPx * 0.278));
  const inset = Math.min(44, Math.max(22, widthPx * 0.035));
  const left = side + inset,
    right = widthPx - left,
    middle = (widthPx - center) / 2,
    gap = (middle - left) * 0.52;
  function filter(p?: Pick) {
    pin(p);
    highlight(undefined);
    page(0);
    box.current?.scrollTo({ top: 0 });
  }
  const drawCluster = (side: Mode) => (g: Cluster) => {
    const picked = focus?.kind === side && focus.key === g.key;
    return (
      <ClusterNode
        key={side + g.key}
        side={side}
        group={g}
        picked={picked}
        faded={dim(g.indexes)}
        focus={() => filter(picked ? undefined : { kind: side, key: g.key })}
        hover={(on) => highlight(on ? { kind: side, key: g.key } : undefined)}
      />
    );
  };
  return (
    <section className="map-page" aria-label="问题地图">
      <div className="map-heading">
        <div>
          <h1>问题地图</h1>
          <p>从页面追到报错，再看哪些问题指向同一份源码。</p>
        </div>
        <div className="map-stat">
          <span>
            <b>{pages}</b> 页面
          </span>
          <i />
          <span>
            <b>{filtered.length}</b> 问题
          </span>
          <i />
          <span>
            <b>{sources}</b> 文件
          </span>
        </div>
      </div>
      <div className="map-toolbar">
        <div className="query">
          <Search />
          <input
            type="search"
            aria-label="搜索地图"
            value={q}
            onChange={(e) => {
              search(e.target.value);
              page(0);
            }}
            placeholder="搜索页面、问题或源码"
          />
        </div>
        <div className="segments">
          <button
            aria-pressed={by === 'file'}
            onClick={() => {
              group('file');
              page(0);
            }}
          >
            按文件聚合
          </button>
          <button
            aria-pressed={by === 'page'}
            onClick={() => {
              group('page');
              page(0);
            }}
          >
            按页面聚合
          </button>
        </div>
        <span className="spacer" />
        <select
          value={scope}
          aria-label="地图范围"
          onChange={(e) => {
            limit(e.target.value);
            page(0);
          }}
        >
          <option value="active">未解决问题</option>
          <option value="high">仅 P0 / P1</option>
          <option value="all">包含已归档</option>
        </select>
        <button onClick={back}>
          <Undo2 />
          返回列表
        </button>
      </div>
      {focus && (
        <div className="map-filter">
          <Focus />
          已聚焦{focus.kind === 'file' ? '文件' : '页面'} <code>{focus.key || '未匹配'}</code>
          <button className="link" onClick={() => filter()}>
            <X />
            取消聚焦
          </button>
        </div>
      )}
      <div className="map-canvas" ref={box}>
        {!data.rows.length ? (
          <div className="blank-main">
            <div className="orbit">
              <Waypoints />
            </div>
            <h2>没有匹配的链路</h2>
            <button
              onClick={() => {
                filter();
                search('');
                limit('all');
              }}
            >
              查看所有问题
            </button>
          </div>
        ) : (
          <div
            className="map-grid"
            style={
              {
                width: widthPx,
                '--node-side': side + 'px',
                '--node-mid': center + 'px',
                '--offset': inset + 'px',
              } as React.CSSProperties
            }
          >
            <div className="map-labels">
              <span>
                <Globe />
                来源页面
              </span>
              <span>
                <CircleAlert />
                已观测问题
              </span>
              <span>
                <FileCode2 />
                首查文件
              </span>
            </div>
            <div className="diagram" style={{ height: data.height }}>
              <svg aria-hidden viewBox={'0 0 ' + widthPx + ' ' + data.height} preserveAspectRatio="none">
                <defs>
                  <linearGradient id="left-flow" gradientUnits="userSpaceOnUse" x1={left} x2={middle}>
                    <stop stopColor="var(--blue)" />
                    <stop offset="1" stopColor="var(--accent)" />
                  </linearGradient>
                  <linearGradient
                    id="right-flow"
                    gradientUnits="userSpaceOnUse"
                    x1={widthPx - middle}
                    x2={right}
                  >
                    <stop stopColor="var(--accent)" />
                    <stop offset="1" stopColor="var(--purple)" />
                  </linearGradient>
                </defs>
                {data.rows.map(({ page, entry, file, y }, i) => {
                  const first =
                    'M' +
                    left +
                    ',' +
                    page.y +
                    ' C' +
                    (left + gap) +
                    ',' +
                    page.y +
                    ' ' +
                    (middle - gap) +
                    ',' +
                    y +
                    ' ' +
                    middle +
                    ',' +
                    y;
                  const last =
                    'M' +
                    (widthPx - middle) +
                    ',' +
                    y +
                    ' C' +
                    (widthPx - middle + gap) +
                    ',' +
                    y +
                    ' ' +
                    (right - gap) +
                    ',' +
                    file.y +
                    ' ' +
                    right +
                    ',' +
                    file.y;
                  const hot = hoverRows.includes(i);
                  const stroke = Math.min(5, 1.4 + Math.log2(entry.count) * 0.78);
                  return (
                    <g
                      key={entry.id}
                      className={'flow-line' + (dim([i]) ? ' dim' : hot ? ' lit' : '')}
                      fill="none"
                      strokeWidth={stroke}
                      strokeLinecap="round"
                    >
                      <path
                        d={first}
                        stroke="url(#left-flow)"
                        strokeDasharray={page.unknown ? '4 5' : undefined}
                      />
                      <path
                        d={last}
                        stroke="url(#right-flow)"
                        strokeDasharray={file.unknown ? '4 5' : undefined}
                      />
                      {!page.unknown && (
                        <path
                          d={first}
                          className="comet"
                          pathLength={100}
                          style={{ animationDelay: -(i * 0.42) + 's' }}
                        />
                      )}
                      {!file.unknown && (
                        <path
                          d={last}
                          className="comet"
                          pathLength={100}
                          style={{ animationDelay: -(i * 0.42 + 1.65) + 's' }}
                        />
                      )}
                    </g>
                  );
                })}
              </svg>
              {data.pages.map(drawCluster('page'))}
              {data.files.map(drawCluster('file'))}
              {data.rows.map(({ entry: e, y }, i) => (
                <button
                  key={e.id}
                  title={e.title}
                  style={{ top: y - nodeHeight / 2 }}
                  onClick={() => open(e.id)}
                  onMouseEnter={() => highlight(i)}
                  onMouseLeave={() => highlight(undefined)}
                  onFocus={() => highlight(i)}
                  onBlur={() => highlight(undefined)}
                  className={'map-node map-issue' + (dim([i]) ? ' dim' : '')}
                >
                  <Priority level={e.level} />
                  <span className="node-body">
                    <b>{e.title}</b>
                    <small>
                      {e.id} · {kindNames[e.kind]} · {e.count} 次
                    </small>
                  </span>
                  <ArrowUpRight />
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
      <div className="map-foot">
        <small>选择页面或文件可聚焦，点击中间的问题查看证据。线条粗细表示次数，虚线表示缺少定位信息。</small>
        {batches > 1 && (
          <div className="buttons">
            <button className="icon" disabled={!pos} aria-label="上一组" onClick={() => page(pos - 1)}>
              <ChevronLeft />
            </button>
            {pos + 1} / {batches}
            <button
              className="icon"
              disabled={pos === batches - 1}
              aria-label="下一组"
              onClick={() => page(pos + 1)}
            >
              <ChevronRight />
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
