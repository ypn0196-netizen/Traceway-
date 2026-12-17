import type { Summary } from '../shared/model';
import { pathname } from '../shared/privacy';

export interface Cluster {
  key: string;
  label: string;
  indexes: number[];
  count: number;
  y: number;
  unknown: boolean;
}
export interface FlowRow {
  entry: Summary;
  page: Cluster;
  file: Cluster;
  y: number;
}
export const nodeHeight = 62;
export const pitch = 86;
export function sourceKey(entry: Summary) {
  return entry.file?.replace(/:\d+$/, '') || '';
}
export function pageKey(entry: Summary) {
  return entry.page || '';
}
export function mapData(entries: Summary[]) {
  const pages = new Map<string, Cluster>(),
    files = new Map<string, Cluster>();
  const height = Math.max(286, entries.length * pitch + 30);
  const y = (index: number) => height / 2 + (index - (entries.length - 1) / 2) * pitch;
  function append(map: Map<string, Cluster>, key: string, label: string, i: number, count: number) {
    const group = map.get(key) ?? { key, label, indexes: [], count: 0, y: 0, unknown: !key };
    group.indexes.push(i);
    group.count += count;
    map.set(key, group);
    return group;
  }
  const rows: FlowRow[] = entries.map((entry, i) => {
    const file = sourceKey(entry),
      page = pageKey(entry);
    return {
      entry,
      y: y(i),
      page: append(pages, page, pathname(page) || '未记录页面', i, entry.count),
      file: append(files, file, file.split('/').pop() || '待补充源码', i, entry.count),
    };
  });
  function layout(items: Map<string, Cluster>) {
    const result = [...items.values()];
    for (const group of result)
      group.y = group.indexes.reduce((sum, i) => sum + y(i), 0) / group.indexes.length;
    result.sort((a, b) => a.y - b.y);
    // Keep clusters close to their members while separating intersecting boxes.
    const minGap = nodeHeight + 13;
    for (let i = 1; i < result.length; i++) result[i]!.y = Math.max(result[i]!.y, result[i - 1]!.y + minGap);
    let bottom = height - nodeHeight / 2 - 10;
    for (let i = result.length - 1; i >= 0; i--) {
      const item = result[i]!;
      item.y = Math.min(bottom, item.y);
      bottom = item.y - minGap;
    }
    return result;
  }
  return { pages: layout(pages), files: layout(files), rows, height };
}
export function groupEntries(entries: Summary[], by: 'file' | 'page') {
  const key = by === 'file' ? sourceKey : pageKey;
  const groups = new Map<string, Summary[]>();
  for (const entry of entries) {
    const value = key(entry);
    if (!groups.has(value)) groups.set(value, []);
    groups.get(value)!.push(entry);
  }
  return [...groups]
    .sort(
      ([k, a], [v, b]) =>
        Number(!k) - Number(!v) ||
        b.length - a.length ||
        a[0]!.level.localeCompare(b[0]!.level) ||
        b[0]!.last - a[0]!.last,
    )
    .flatMap(([, list]) => list);
}
