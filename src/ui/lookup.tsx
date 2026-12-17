import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, FileCode2, Pin, PinOff, Search } from 'lucide-react';
import type { SearchHit, Snippet } from '../shared/model';
import { api, FormError, Modal, readable, useAction } from './common';
import type { DialogProps } from './dialogs';

export function Lookup({ board, current, detail, close, changed, toast }: DialogProps) {
  const binding = current.useCurrent ? detail : undefined;
  const project = board.project.id;
  const start = binding?.event.method
    ? binding.event.method + ' ' + binding.path
    : binding?.event.frames[0]
      ? binding.event.frames[0].file + ':' + binding.event.frames[0].line
      : '';
  const [q, type] = useState(start),
    [hits, setHits] = useState<SearchHit[]>([]),
    [index, select] = useState(0);
  const [snippet, preview] = useState<Snippet>(),
    [pending, load] = useState(false),
    [problem, fail] = useState('');
  const { busy, error, run } = useAction();
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const abort = new AbortController();
    setHits([]);
    load(!!q.trim());
    select(0);
    fail('');
    preview(undefined);
    if (!q.trim()) return;
    const timer = setTimeout(() => {
      void api<SearchHit[]>('lookup', { project, q }, undefined, abort.signal)
        .then((rows) => {
          if (!abort.signal.aborted) {
            setHits(rows);
            load(false);
          }
        })
        .catch((err) => {
          if (!abort.signal.aborted) {
            fail(readable(err));
            load(false);
          }
        });
    }, 135);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [project, q, board.project.indexed]);
  useEffect(() => {
    const abort = new AbortController();
    preview(undefined);
    if (!hits[index]) return;
    fail('');
    list.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' });
    void api<Snippet>('lookup', { project, q, preview: String(index) }, undefined, abort.signal)
      .then((snippet) => {
        if (!abort.signal.aborted) preview(snippet);
      })
      .catch((err) => {
        if (!abort.signal.aborted) fail(readable(err));
      });
    return () => abort.abort();
  }, [hits, index, project, q]);
  const bind = (remove = false, line?: number) =>
    run(async () => {
      if (!binding || (!remove && !snippet)) return;
      await api(
        'anchor',
        { project, id: binding.id },
        remove ? { remove: true } : { file: snippet!.file, line: line ?? snippet!.at },
      );
      changed();
      close();
      toast(remove ? '已恢复自动匹配' : '已保存首查位置，其他证据仍然保留');
    });
  return (
    <Modal
      title={binding ? '手动定位 · ' + binding.id : '检索项目源码'}
      close={close}
      busy={busy}
      variant="lookup"
    >
      <div className="form-stack">
        <div className="query">
          <Search />
          <input
            aria-label="检索项目源码"
            type="search"
            data-focus
            value={q}
            maxLength={180}
            onFocus={(e) => e.currentTarget.select()}
            onChange={(e) => type(e.target.value)}
            placeholder="路径:行号、函数名、接口、字符串或元素 ID"
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || !hits.length) return;
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                select((index + hits.length + (e.key === 'ArrowDown' ? 1 : -1)) % hits.length);
              }
            }}
          />
        </div>
        <div className="lookup-grid">
          <div className="lookup-list" ref={list} role="listbox" aria-label="索引匹配项">
            {!hits.length && (
              <div className="lookup-hint">
                <FileCode2 />
                {pending
                  ? '正在查找…'
                  : q.trim()
                    ? '没有匹配项，可尝试更短的关键词。'
                    : '输入关键词，在当前项目的索引中查找。'}
              </div>
            )}
            {hits.map((h, i) => (
              <button
                key={h.file + ':' + h.line}
                role="option"
                aria-selected={i === index}
                onClick={() => select(i)}
                title={h.file + ':' + h.line}
              >
                <div>
                  <small>{h.via}</small>
                  <b>{h.label}</b>
                </div>
                <code>
                  {h.file}:{h.line}
                </code>
              </button>
            ))}
          </div>
          <div className="lookup-code">
            {snippet ? (
              <>
                <div className="editor-tools">
                  <FileCode2 />
                  <code>
                    {snippet.file}
                    <em>:{snippet.at}</em>
                  </code>
                  <span className="spacer" />
                  <a className="editor-link" href={snippet.editor}>
                    VS Code <ArrowUpRight />
                  </a>
                </div>
                <div className="editor-body">
                  <div className="code-grid">
                    {snippet.lines.map((line, i) => (
                      <div
                        key={i}
                        className={'code-line' + (i + snippet.first === snippet.at ? ' highlight' : '')}
                      >
                        <span className="line-no">{i + snippet.first}</span>
                        <code>{line}</code>
                      </div>
                    ))}
                  </div>
                </div>
                {snippet.shifted && (
                  <p className="editor-error">文件已变化或行号超出范围，请核对后重新索引。</p>
                )}
              </>
            ) : (
              <div className="lookup-hint">从匹配结果中选择位置预览代码</div>
            )}
          </div>
        </div>
        <FormError error={error || problem} />
        <div className="lookup-footer">
          <small>{hits.length === 40 ? '前 40 条' : hits.length + ' 个结果'} · ↑ ↓ 切换匹配项</small>
          {binding?.anchor && (
            <button disabled={busy} onClick={() => bind(true)}>
              <PinOff />
              恢复自动定位
            </button>
          )}
          {binding && (
            <button
              disabled={
                !snippet ||
                snippet.shifted ||
                busy ||
                snippet.file !== hits[index]?.file ||
                snippet.at !== hits[index]?.line
              }
              className="primary"
              onClick={() => bind()}
            >
              <Pin />
              设为首查位置
            </button>
          )}
        </div>
      </div>
    </Modal>
  );
}
