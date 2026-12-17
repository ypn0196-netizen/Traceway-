import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Boxes,
  Check,
  ChevronRight,
  CircleDot,
  Database,
  FlaskConical,
  Focus,
  GitBranch,
  Globe,
  Maximize2,
  Minus,
  Monitor,
  Network,
  Plus,
  RefreshCw,
  Search,
  Server,
  Sparkles,
  X,
} from 'lucide-react';
import { layerNames, type Blueprint, type CodePoint, type Link, type Layer, projectArea } from '../shared/work';
import { type ProjectTools, useLoad } from './ai-compose';
import { api, useAction } from './common';
import './architecture.css';

const layers: Layer[] = ['ui', 'api', 'service', 'data', 'common', 'test'];
const icon = { ui: Monitor, api: Globe, service: Server, data: Database, common: Boxes, test: FlaskConical };
const linkText: Record<Link['kind'], string> = {
  request: '发起请求',
  import: '引用',
  handle: '处理路由',
  call: '函数调用',
};
const coord = { w: 186, h: 66, gap: 62, pitch: 90 };
interface Block {
  id: string;
  label: string;
  layer: Layer;
  nodes: CodePoint[];
  x: number;
  y: number;
}
function draw(graph: Blueprint, groups: boolean) {
  const blocks = new Map<string, Block>(),
    linkMap = new Map<string, { from: Block; to: Block; labels: string[] }>();
  const lookup = new Map<string, Block>();
  for (const point of graph.points) {
    const id = groups ? point.layer + ':' + point.module : point.id;
    let b = blocks.get(id);
    if (!b) {
      b = { id, label: groups ? point.module : point.label, layer: point.layer, nodes: [], x: 0, y: 0 };
      blocks.set(id, b);
    }
    b.nodes.push(point);
    lookup.set(point.id, b);
  }
  for (const link of graph.links) {
    const from = lookup.get(link.from),
      to = lookup.get(link.to);
    if (!from || !to || from === to) continue;
    const key = from.id + ' > ' + to.id;
    const row = linkMap.get(key) || { from, to, labels: [] };
    row.labels.push(linkText[link.kind] + ' · ' + link.label);
    linkMap.set(key, row);
  }
  const nodes = [...blocks.values()];
  const cols = layers
    .map((layer) => ({ layer, blocks: nodes.filter((b) => b.layer === layer) }))
    .filter((c) => c.blocks.length);
  const max = Math.max(3, ...cols.map((c) => c.blocks.length));
  for (const [i, col] of cols.entries())
    for (const [j, b] of col.blocks.entries()) {
      b.x = 34 + i * (coord.w + coord.gap);
      b.y = 69 + ((max - col.blocks.length) / 2 + j) * coord.pitch;
    }
  return {
    cols,
    nodes,
    lookup,
    edges: [...linkMap.values()],
    width: Math.max(350, cols.length * (coord.w + coord.gap) + 10),
    height: max * coord.pitch + 90,
  };
}
function curve(a: Block, b: Block) {
  if (a.x === b.x) {
    const x = a.x + coord.w,
      offset = Math.min(66, 24 + Math.abs(a.y - b.y) * 0.09);
    return (
      'M' +
      x +
      ',' +
      (a.y + 32) +
      ' C' +
      (x + offset) +
      ',' +
      (a.y + 32) +
      ' ' +
      (x + offset) +
      ',' +
      (b.y + 32) +
      ' ' +
      x +
      ',' +
      (b.y + 32)
    );
  }
  const right = b.x > a.x,
    start = a.x + (right ? coord.w : 0),
    end = b.x + (right ? 0 : coord.w);
  const mid = (start + end) / 2;
  const rise = Math.abs(a.x - b.x) > coord.w + coord.gap ? Math.min(60, Math.abs(a.x - b.x) / 10) : 0;
  return (
    'M' +
    start +
    ',' +
    (a.y + 32) +
    ' C' +
    mid +
    ',' +
    (a.y + 32 - rise) +
    ' ' +
    mid +
    ',' +
    (b.y + 32 - rise) +
    ' ' +
    end +
    ',' +
    (b.y + 32)
  );
}
function FocusPanel({
  point,
  graph,
  choose,
  props,
  pick,
  chosen,
}: {
  point: CodePoint;
  graph: Blueprint;
  choose: (id: string) => void;
  props: ProjectTools;
  pick: (file: string) => void;
  chosen: string[];
}) {
  const table = useMemo(() => new Map(graph.points.map((p) => [p.id, p])), [graph]);
  const connections = graph.links.filter((e) => e.from === point.id || e.to === point.id);
  const near = projectArea(graph, [point.id], 2, 18);
  const direct = connections
    .map((e) => table.get(e.from === point.id ? e.to : e.from)?.file)
    .filter((s): s is string => !!s);
  const targets = [...new Set([...(point.file ? [point.file] : []), ...direct])].slice(0, 8);
  const Icon = icon[point.layer];
  return (
    <section className="arch-inspect">
      <div className="line-title">
        <span className={'layer-tag ' + point.layer}>
          <Icon />
          {layerNames[point.layer]}
        </span>
        <span className="spacer" />
        {point.changed && <small className="green">工作区有改动</small>}
      </div>
      <h3>{point.label}</h3>
      {point.file && <code className="full-path">{point.file}</code>}
      <div className="arch-inspect-actions">
        <button
          className="primary"
          onClick={() =>
            props.compose({
              goal:
                '分析 ' +
                (point.file || point.label) +
                ' 在项目中的职责、上下游依赖和可能受影响的场景，给出修改与验证建议。',
              files: targets,
              strategy: 'ask',
              tickets: point.tickets.slice(0, 2),
            })
          }
        >
          <Sparkles />让 AI 分析
        </button>
        {point.file && (
          <button onClick={() => pick(point.file!)} title="加入这次任务范围">
            {chosen.includes(point.file) ? <Check /> : <Plus />}
            {chosen.includes(point.file) ? '已选' : '选入'}
          </button>
        )}
      </div>
      {point.tickets.length > 0 && (
        <div className="arch-set">
          <h4>关联问题</h4>
          {point.tickets.map((t) => (
            <button key={t} onClick={() => props.issue(t)}>
              <CircleDot />
              {t}
              <span>{props.board.entries.find((e) => e.id === t)?.title}</span>
              <ChevronRight />
            </button>
          ))}
        </div>
      )}
      <div className="arch-set">
        <h4>
          直接依赖与调用 <small>{connections.length}</small>
        </h4>
        {!connections.length && <small>没有发现静态连接。动态调用或未支持的框架可能遗漏。</small>}
        {connections.slice(0, 40).map((link, i) => {
          const out = link.from === point.id,
            other = table.get(out ? link.to : link.from)!;
          return (
            <button key={i} title={other.file || other.label} onClick={() => choose(other.id)}>
              {out ? <ArrowRight /> : <ArrowLeft />}
              <div>
                <strong>{other.label}</strong>
                <small>
                  {linkText[link.kind]} · {link.label}
                  {link.line ? ' :' + link.line : ''}
                </small>
              </div>
              <ChevronRight />
            </button>
          );
        })}
      </div>
      {point.symbols.length > 0 && (
        <div className="arch-set symbols">
          <h4>函数与声明</h4>
          <div>
            {point.symbols.map((s, i) => (
              <code key={i}>{s}</code>
            ))}
          </div>
        </div>
      )}
      <div className="arch-set">
        <h4>两跳影响范围</h4>
        <p>检索到 {Math.max(0, near.points.length - 1)} 个相邻节点。图中表示静态引用和可能的接口匹配。</p>
        <button
          className="link"
          onClick={() =>
            props.compose({
              goal: '评估改动 ' + point.label + ' 的连带影响，为相关模块设计回归测试。',
              files: near.points.flatMap((p) => (p.file ? [p.file] : [])).slice(0, 14),
              strategy: 'team',
            })
          }
        >
          用影响范围建任务
          <ArrowUpRight />
        </button>
      </div>
    </section>
  );
}
export function Architecture(props: ProjectTools & { start?: string }) {
  const { board } = props;
  const { data: graph, error } = useLoad<Blueprint>('architecture', board.project.id, board.revision);
  const { busy, run, error: scanError } = useAction();
  const [query, search] = useState(''),
    [focus, select] = useState(props.start ? 'f:' + props.start : ''),
    [batch, pick] = useState<string[]>([]);
  const [scope, limit] = useState<'overview' | 'focus' | 'modules'>(props.start ? 'focus' : 'overview');
  const [scale, zoom] = useState(1),
    [userZoom, manual] = useState(false),
    [space, size] = useState({ width: 850, height: 590 });
  const [over, hover] = useState(''),
    [changed, git] = useState(false),
    [full, expand] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; left: number; top: number }>(null);
  const empty: Blueprint = { points: [], links: [], partial: false };
  const all = graph || empty;
  const matched = useMemo(
    () =>
      all.points.filter(
        (n) =>
          (!changed || n.changed) &&
          [n.file, n.label, n.module, ...n.symbols]
            .join(' ')
            .toLowerCase()
            .includes(query.trim().toLowerCase()),
      ),
    [graph, changed, query],
  );
  const chosen =
    all.points.find((n) => n.id === focus) ||
    all.points.find((n) => n.layer === 'api' && n.label.includes('pay')) ||
    matched[0] ||
    all.points[0];
  const groups = scope === 'modules' || (scope === 'overview' && !query && !changed && all.points.length > 32);
  const area = useMemo(() => {
    if (!graph) return empty;
    if (scope === 'focus' && chosen)
      return { ...projectArea(graph, [chosen.id], 2, 40), partial: graph.partial };
    if (query || changed)
      return {
        ...projectArea(
          graph,
          matched.slice(0, 24).map((n) => n.id),
          1,
          50,
        ),
        partial: graph.partial,
      };
    if (groups) {
      const keys = new Set<string>();
      const points = graph.points.filter((p) => {
        const id = p.layer + ':' + p.module;
        if (keys.size >= 72 && !keys.has(id)) return false;
        keys.add(id);
        return true;
      });
      return { ...graph, points, partial: points.length < graph.points.length || graph.partial };
    }
    return graph;
  }, [graph, query, matched, scope, chosen?.id, changed, groups]);
  const layout = useMemo(() => draw(area, groups), [area, groups]);
  const highlighted = layout.lookup.get(over || chosen?.id || '')?.id;
  const linked = new Set(
    layout.edges.flatMap((e) =>
      e.from.id === highlighted ? [e.to.id] : e.to.id === highlighted ? [e.from.id] : [],
    ),
  );
  useEffect(() => {
    if (!box.current) return;
    const el = box.current;
    const observer = new ResizeObserver(() => size({ width: el.clientWidth, height: el.clientHeight }));
    observer.observe(el);
    return () => observer.disconnect();
  }, [!!graph]);
  const fit = Math.min(
    1.15,
    Math.max(0.62, Math.min((space.width - 8) / layout.width, (space.height - 8) / layout.height)),
  );
  const ratio = userZoom ? scale : fit;
  const scaleBy = (n: number) => {
    manual(true);
    zoom(Math.max(0.45, Math.min(1.65, ratio + n)));
  };
  function choose(id: string, refocus = false) {
    select(id);
    search('');
    git(false);
    hover('');
    if (refocus || groups || !layout.lookup.has(id)) limit('focus');
    manual(false);
  }
  const pickFile = (file: string) =>
    pick((xs) => (xs.includes(file) ? xs.filter((f) => f !== file) : [...xs, file].slice(0, 16)));
  if (!graph) return <div className="boot">{error || '正在构建项目架构…'}</div>;
  return (
    <main className={'arch-page' + (full ? ' full' : '')}>
      <div className="arch-top">
        <div className="relative arch-search">
          <div className="query">
            <Search />
            <input
              type="search"
              value={query}
              onChange={(e) => {
                search(e.target.value);
                limit('overview');
              }}
              placeholder="文件、方法、接口或目录"
              aria-label="搜索项目架构"
            />
          </div>
          {query && (
            <div className="menu loc-results">
              {matched.slice(0, 12).map((n) => (
                <button key={n.id} onClick={() => choose(n.id, true)}>
                  {n.file || n.label}
                </button>
              ))}
              {!matched.length && <small>没有匹配节点</small>}
            </div>
          )}
        </div>
        <div className="segments">
          {(
            [
              ['overview', '全局'],
              ['modules', '模块'],
              ['focus', '聚焦两跳'],
            ] as const
          ).map(([k, name]) => (
            <button
              key={k}
              aria-pressed={scope === k}
              onClick={() => {
                limit(k);
                manual(false);
                search('');
                git(false);
              }}
            >
              {name}
            </button>
          ))}
        </div>
        <button
          className={'text-subtle' + (changed ? ' active' : '')}
          onClick={() => {
            git(!changed);
            limit('overview');
          }}
        >
          <GitBranch />
          变更 {board.project.modified}
        </button>
        <span className="spacer" />
        <button
          className="text-subtle"
          disabled={busy}
          onClick={() =>
            run(async () => {
              await api('refresh', { project: board.project.id }, {});
              props.refresh();
              props.toast('架构索引已更新');
            })
          }
        >
          <RefreshCw />
          {busy ? '扫描中' : '重新索引'}
        </button>
        <button
          className="icon"
          title={full ? '退出大图' : '展开大图'}
          aria-label="切换大图"
          onClick={() => expand(!full)}
        >
          {full ? <X /> : <Maximize2 />}
        </button>
      </div>
      {scanError && <div className="error-text">{scanError}</div>}
      <div className="arch-work">
        <div className="arch-board">
          <div
            className="arch-viewport"
            ref={box}
            onPointerDown={(e) => {
              if ((e.target as HTMLElement).closest('button')) return;
              drag.current = {
                x: e.clientX,
                y: e.clientY,
                left: e.currentTarget.scrollLeft,
                top: e.currentTarget.scrollTop,
              };
              e.currentTarget.setPointerCapture(e.pointerId);
            }}
            onPointerMove={(e) => {
              const d = drag.current;
              if (d) {
                e.currentTarget.scrollLeft = d.left - e.clientX + d.x;
                e.currentTarget.scrollTop = d.top - e.clientY + d.y;
              }
            }}
            onPointerUp={() => (drag.current = null)}
            onPointerCancel={() => (drag.current = null)}
          >
            {!layout.nodes.length ? (
              <div className="blank-main">
                <Network />
                <h2>{changed ? '没有已索引的 Git 变更' : '未找到匹配的架构节点'}</h2>
                <button
                  onClick={() => {
                    search('');
                    git(false);
                    limit('overview');
                  }}
                >
                  回到全局
                </button>
              </div>
            ) : (
              <div
                className="arch-stage"
                style={{ width: Math.ceil(layout.width * ratio), height: Math.ceil(layout.height * ratio) }}
              >
                <div
                  className="arch-world"
                  style={{ width: layout.width, height: layout.height, transform: 'scale(' + ratio + ')' }}
                >
                  {layout.cols.map((col, i) => {
                    const Icon = icon[col.layer];
                    return (
                      <span
                        key={i}
                        className={'arch-layer ' + col.layer}
                        style={{ left: 34 + i * (coord.w + coord.gap) }}
                      >
                        <Icon />
                        {layerNames[col.layer]}
                        <small>{col.blocks.length}</small>
                      </span>
                    );
                  })}
                  <svg aria-hidden viewBox={'0 0 ' + layout.width + ' ' + layout.height} className="wires">
                    <defs>
                      <marker
                        id="arch-arrow"
                        viewBox="0 0 10 10"
                        refX="8"
                        refY="5"
                        markerWidth="5"
                        markerHeight="5"
                        orient="auto-start-reverse"
                      >
                        <path d="M0 0 10 5 0 10z" fill="var(--sub)" />
                      </marker>
                    </defs>
                    {layout.edges.slice(0, 350).map((edge, i) => {
                      const active = edge.from.id === highlighted || edge.to.id === highlighted;
                      return (
                        <g key={i} className={active ? 'lit' : ''}>
                          <path d={curve(edge.from, edge.to)} markerEnd="url(#arch-arrow)" />
                          {active && (
                            <path d={curve(edge.from, edge.to)} pathLength="100" className="segment" />
                          )}
                        </g>
                      );
                    })}
                  </svg>
                  {layout.nodes.map((n) => {
                    const Icon = icon[n.layer];
                    const count = n.nodes.reduce((v, p) => v + p.tickets.length, 0);
                    const isGroup = n.nodes.length > 1;
                    const match = matched.find((x) => n.nodes.includes(x)) || n.nodes[0]!;
                    return (
                      <button
                        className={
                          'arch-node ' +
                          n.layer +
                          (over && !linked.has(n.id) && n.id !== highlighted ? ' faded' : '')
                        }
                        key={n.id}
                        title={n.nodes
                          .map((p) => p.file || p.label)
                          .slice(0, 10)
                          .join('\n')}
                        aria-pressed={n.id === highlighted}
                        style={{ left: n.x, top: n.y, width: coord.w, height: coord.h }}
                        onMouseEnter={() => hover(match.id)}
                        onMouseLeave={() => hover('')}
                        onDoubleClick={() => choose(match.id, true)}
                        onClick={() => {
                          select(match.id);
                          if (!groups) search('');
                        }}
                      >
                        <div>
                          <Icon />
                          <strong>{n.label}</strong>
                          {count > 0 && <em>{count}</em>}
                        </div>
                        <small>
                          {isGroup
                            ? n.nodes.length + ' 个节点'
                            : n.layer === 'api'
                              ? 'HTTP · 接口关系'
                              : match.module}
                          {n.nodes.some((p) => p.changed) ? ' · 有改动' : ''}
                        </small>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
          <div className="arch-zoom">
            <button aria-label="缩小" onClick={() => scaleBy(-0.1)}>
              <Minus />
            </button>
            <small>{Math.round(ratio * 100)}%</small>
            <button aria-label="放大" onClick={() => scaleBy(0.1)}>
              <Plus />
            </button>
            <button aria-label="适应画布" onClick={() => manual(false)}>
              <Focus />
            </button>
          </div>
        </div>
        {chosen && (
          <div className="arch-side">
            {groups && layout.lookup.get(chosen.id) && (
              <label className="member-picker">
                模块内节点
                <select value={chosen.id} onChange={(e) => choose(e.target.value, true)}>
                  {layout.lookup.get(chosen.id)!.nodes.map((n) => (
                    <option key={n.id} value={n.id}>
                      {n.label}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <FocusPanel
              point={chosen}
              graph={all}
              choose={(id) => choose(id, true)}
              props={props}
              chosen={batch}
              pick={pickFile}
            />
          </div>
        )}
      </div>
      <div className="arch-foot">
        <small>
          {board.project.files} 个文件 · {all.points.filter((n) => n.layer === 'api').length} 个接口 ·{' '}
          {all.links.length} 条关系{area.partial ? ' · 已截取，请搜索聚焦' : ''}
        </small>
        <span className="spacer" />
        {batch.length > 0 ? (
          <>
            <button className="text-subtle" onClick={() => pick([])}>
              清除
            </button>
            <button
              className="primary"
              onClick={() =>
                props.compose({ files: batch, goal: '请结合这些文件梳理实现关系、潜在影响和验证计划。' })
              }
            >
              <Sparkles />
              带上 {batch.length} 个文件
            </button>
          </>
        ) : (
          <small>拖动画布 · 双击聚焦 · 选择节点交给 AI</small>
        )}
      </div>
    </main>
  );
}
