import { Graph, layout } from '@dagrejs/dagre';
import type { XYPosition } from '@xyflow/react';

export const nodeWidth = 194;
export const nodeHeight = 100;
const clearance = 11;
const lead = 17;

type Vertex = { key: string; needs: string[] };
type Bounds = { left: number; right: number; top: number; bottom: number };

export const edgeKey = (source: string, target: string) => `${source}-${target}`;

export function arrangeNodes(nodes: Vertex[]): Map<string, XYPosition> {
  const graph = new Graph()
    .setGraph({ rankdir: 'TB', nodesep: 32, ranksep: 52, edgesep: 16 })
    .setDefaultEdgeLabel(() => ({}));
  for (const { key } of nodes) graph.setNode(key, { width: nodeWidth, height: nodeHeight });
  for (const { key, needs } of nodes) {
    for (const source of needs) if (graph.hasNode(source)) graph.setEdge(source, key);
  }
  layout(graph);
  return new Map(
    nodes.map(({ key }) => {
      const node = graph.node(key);
      return [key, { x: Math.round(node.x - nodeWidth / 2), y: Math.round(node.y - nodeHeight / 2) }];
    }),
  );
}

function crosses(a: XYPosition, b: XYPosition, rect: Bounds): boolean {
  if (a.x === b.x) {
    return (
      rect.left < a.x && a.x < rect.right && Math.min(a.y, b.y) < rect.bottom && Math.max(a.y, b.y) > rect.top
    );
  }
  return (
    rect.top < a.y && a.y < rect.bottom && Math.min(a.x, b.x) < rect.right && Math.max(a.x, b.x) > rect.left
  );
}

function projectedRoute(from: XYPosition, to: XYPosition, rects: Bounds[], offset: number): XYPosition[] {
  const valid = (points: XYPosition[]) =>
    points.every((p, i) => i === 0 || !rects.some((rect) => crosses(points[i - 1]!, p, rect)));
  if (from.x === to.x && from.y <= to.y && valid([from, to])) return [from, to];

  const midpoint = (from.y + to.y) / 2;
  const ys = [midpoint + offset, midpoint, from.y, to.y, ...rects.flatMap((rect) => [rect.top, rect.bottom])];
  if (from.y <= to.y) {
    for (const y of ys) {
      if (y < from.y || y > to.y) continue;
      const points = [from, { x: from.x, y }, { x: to.x, y }, to];
      if (valid(points)) return points;
    }
  }

  const minX = Math.min(from.x, to.x);
  const maxX = Math.max(from.x, to.x);
  const xs = rects.flatMap((rect) => [rect.left, rect.right]);
  const left = Math.min(minX, ...xs) - 9;
  const right = Math.max(maxX, ...xs) + 9;
  const cost = (x: number) => Math.abs(from.x - x) + Math.abs(to.x - x);
  const lanes = [...new Set([left, right, ...xs])].sort((a, b) => cost(a) - cost(b));
  for (const x of lanes) {
    const points = [from, { x, y: from.y }, { x, y: to.y }, to];
    if (valid(points)) return points;
  }

  // Hand-placed cards may block the first or last horizontal lane.
  const levels = [...new Set(ys)].sort((a, b) => a - b);
  for (const x of lanes) {
    const departures = levels.filter((y) => valid([from, { x: from.x, y }, { x, y }]));
    const arrivals = levels.filter((y) => valid([to, { x: to.x, y }, { x, y }]));
    for (const start of departures.sort((a, b) => Math.abs(a - from.y) - Math.abs(b - from.y))) {
      for (const end of arrivals.sort((a, b) => Math.abs(a - to.y) - Math.abs(b - to.y))) {
        const points = [from, { x: from.x, y: start }, { x, y: start }, { x, y: end }, { x: to.x, y: end }, to];
        if (valid(points)) return points;
      }
    }
  }
  return [from, { x: from.x, y: midpoint }, { x: to.x, y: midpoint }, to];
}

export function routeEdges(nodes: Vertex[], positions: Map<string, XYPosition>) {
  const rects = [...positions.values()].map(({ x, y }) => ({
    left: x - clearance,
    right: x + nodeWidth + clearance,
    top: y - clearance,
    bottom: y + nodeHeight + clearance,
  }));
  const routes = new Map<string, XYPosition[]>();
  for (const { key, needs } of nodes) {
    const target = positions.get(key);
    if (!target) continue;
    needs.forEach((source, index) => {
      const origin = positions.get(source);
      if (!origin) return;
      const from = { x: origin.x + nodeWidth / 2, y: origin.y + nodeHeight + lead };
      const to = { x: target.x + nodeWidth / 2, y: target.y - lead };
      const offset = (index - (needs.length - 1) / 2) * 7;
      routes.set(edgeKey(source, key), projectedRoute(from, to, rects, offset));
    });
  }
  return routes;
}

export function roundedRoute(points: XYPosition[]) {
  const distinct = points.filter((p, i) => i === 0 || p.x !== points[i - 1]!.x || p.y !== points[i - 1]!.y);
  const first = distinct[0];
  if (!first) return '';
  let d = `M${first.x},${first.y}`;
  for (let i = 1; i < distinct.length; i++) {
    const prev = distinct[i - 1]!,
      corner = distinct[i]!,
      next = distinct[i + 1];
    if (!next) return `${d} L${corner.x},${corner.y}`;
    const radius = Math.min(
      7,
      Math.hypot(corner.x - prev.x, corner.y - prev.y) / 2,
      Math.hypot(corner.x - next.x, corner.y - next.y) / 2,
    );
    const enter = {
      x: corner.x + Math.sign(prev.x - corner.x) * radius,
      y: corner.y + Math.sign(prev.y - corner.y) * radius,
    };
    const exit = {
      x: corner.x + Math.sign(next.x - corner.x) * radius,
      y: corner.y + Math.sign(next.y - corner.y) * radius,
    };
    d += ` L${enter.x},${enter.y} Q${corner.x},${corner.y} ${exit.x},${exit.y}`;
  }
  return d;
}
