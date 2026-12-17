import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  ArrowUpRight,
  Check,
  ChevronRight,
  Code2,
  Copy,
  FileCode2,
  GitBranch,
  LocateFixed,
  Maximize2,
  Minimize2,
  SearchX,
  Server,
  SquareFunction,
  Unplug,
} from 'lucide-react';
import type { Detail, Location, Snippet } from '../shared/model';
import { api, copy, fileName, readable, type Feedback } from './common';
import { CompareSource } from './changes';
import { demoKey } from '../shared/model';

const lex =
  /(\/\/.*$|^\s*#.*$|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\b(?:async|const|let|var|new|try|catch|export|default|function|del|def|class|public|private|static|return|import|from|as|type|await|throw|if|else|for|while|of|in|switch|case|break|yield|extends|interface|func|package|void|except|raise)\b|\b(?:true|false|null|undefined|NaN|\d+(?:\.\d+)?)\b|\b[\w$]+(?=\s*\()|=>|===|!==|==|\?\.|&&|\|\|)/g;
function colorize(text: string): ReactNode {
  return text.split(lex).map((token, i) => {
    if (i % 2 === 0) return token;
    const type = /^(?:\/\/|\s*#)/.test(token)
      ? 'comment'
      : /^["'`]/.test(token)
        ? 'literal'
        : /^(?:true|false|null|undefined|\d|NaN)/.test(token)
          ? 'number'
          : /^[^\w]/.test(token)
            ? 'op'
            : /^(?:async|const|let|var|new|try|catch|export|default|function|del|def|class|public|private|static|return|import|from|as|type|await|throw|if|else|for|while|of|in|switch|case|break|yield|extends|interface|func|package|void|except|raise)$/.test(
                  token,
                )
              ? 'word'
              : 'fn';
    return (
      <span className={'tok-' + type} key={i}>
        {token}
      </span>
    );
  });
}
const icons = {
  origin: Code2,
  stack: SquareFunction,
  element: LocateFixed,
  handler: Server,
  literal: LocateFixed,
  candidate: Unplug,
  callee: GitBranch,
  manual: LocateFixed,
};
export const certainty = { observed: '现场记录', matched: '源码匹配', possible: '待核实', manual: '手动定位' };
export function Locations({
  detail,
  selected,
  choose,
}: {
  detail: Detail;
  selected: number;
  choose: (n: number) => void;
}) {
  const path = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = path.current?.querySelector<HTMLElement>('[aria-pressed=true]');
    if (el && path.current) {
      const rect = el.getBoundingClientRect(),
        pane = path.current.getBoundingClientRect();
      if (rect.right > pane.right || rect.left < pane.left)
        path.current.scrollLeft += rect.left - pane.left - 12;
    }
  }, [selected]);
  if (!detail.locations.length)
    return (
      <div className="no-source">
        <SearchX />
        <div>
          <b>没有唯一匹配的源码位置</b>
          <p>
            {detail.event.frames[0]
              ? '检查项目目录、分支和 Source Map，或从现场查看原始堆栈。'
              : '可以导入含「文件路径:行号」的堆栈，或在出错页面开启扩展。'}
          </p>
        </div>
      </div>
    );
  return (
    <div className="path" ref={path} data-length={Math.min(4, detail.locations.length)}>
      {detail.locations.map((loc, i) => {
        const Icon = icons[loc.role];
        return (
          <div className="path-piece" key={loc.file + loc.line}>
            {i > 0 && (
              <div className="path-link">
                <i />
                <ChevronRight />
              </div>
            )}
            <button
              className={'path-stop role-' + loc.role}
              aria-pressed={i === selected}
              onClick={() => choose(i)}
              title={loc.basis + ' · ' + loc.file + ':' + loc.line}
            >
              <div>
                <Icon />
                {loc.label}
                {i === detail.startAt && (
                  <span className="start-here">{loc.certainty === 'possible' ? '候选' : '首查'}</span>
                )}
              </div>
              <code>
                {fileName(loc.file)}
                <em>:{loc.line}</em>
              </code>
            </button>
          </div>
        );
      })}
    </div>
  );
}

export function CodeView({
  project,
  detail,
  selected,
  toast,
  revision,
}: {
  project: string;
  detail: Detail;
  selected: number;
  toast: Feedback;
  revision: number;
}) {
  const pos: Location | undefined = detail.locations[selected];
  const [snippet, setSnippet] = useState<Snippet>(),
    [error, setError] = useState(''),
    [expand, setExpand] = useState(false);
  const [copied, setCopied] = useState(false);
  const [compare, setCompare] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const id = detail.id,
    uid = detail.event.uid;
  useEffect(() => {
    if (!pos) return;
    const controller = new AbortController();
    setError('');
    setSnippet(undefined);
    void api<Snippet>(
      'source',
      { project, id, sample: uid, location: String(selected), expand: expand ? '1' : '' },
      undefined,
      controller.signal,
    )
      .then((data) => {
        if (!controller.signal.aborted) setSnippet(data);
      })
      .catch((err) => {
        if (!controller.signal.aborted) setError(readable(err));
      });
    return () => controller.abort();
  }, [project, id, uid, selected, expand, revision, pos?.file, pos?.line]);
  useEffect(() => {
    const container = box.current;
    const line = container?.querySelector<HTMLElement>('.highlight');
    if (container && line)
      container.scrollTop = line.offsetTop - (container.clientHeight - line.clientHeight) / 2;
  }, [snippet]);
  if (!pos) return null;
  return (
    <section className={'editor' + (expand ? ' expanded' : '')} aria-label="代码预览">
      <div className="editor-tools">
        <span className="file-icon">
          <FileCode2 />
        </span>
        <code title={pos.file + ':' + pos.line}>
          {pos.file}
          <em>:{pos.line}</em>
        </code>
        <button
          aria-label="复制文件位置"
          title="复制文件位置"
          className="icon"
          onClick={() => {
            void copy(pos.file + ':' + pos.line, toast, '已复制文件位置');
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          }}
        >
          {copied ? <Check /> : <Copy />}
        </button>
        <span className="spacer" />
        {project !== demoKey && (
          <button
            className="text-subtle diff-control"
            onClick={() => setCompare(true)}
            aria-label="查看 Git 对比"
          >
            <GitBranch />
            Git 对比
          </button>
        )}
        {snippet && (
          <a className="editor-link" href={snippet.editor} title="用 VS Code 打开源码">
            VS Code <ArrowUpRight size={13} />
          </a>
        )}
        <button
          className="icon"
          title={expand ? '收起代码' : '展开上下文'}
          aria-label={expand ? '收起代码' : '展开上下文'}
          onClick={() => setExpand(!expand)}
        >
          {expand ? <Minimize2 /> : <Maximize2 />}
        </button>
      </div>
      {error ? (
        <p className="editor-error">{error}</p>
      ) : !snippet ? (
        <div className="shimmer" />
      ) : (
        <div className="editor-body" ref={box} tabIndex={0} aria-label="源码内容">
          <div className="code-grid">
            {snippet.lines.map((line, i) => {
              const n = i + snippet.first,
                hot = n === snippet.at;
              return (
                <div key={n} className={'code-line' + (hot ? ' highlight' : '')}>
                  <span aria-hidden="true" className="line-no">
                    {n}
                  </span>
                  <code>{colorize(line) || ' '}</code>
                </div>
              );
            })}
          </div>
        </div>
      )}
      <div className="editor-base">
        <span className={'confidence ' + pos.certainty}>
          <i />
          {certainty[pos.certainty]}
        </span>
        <span title={pos.basis}>{pos.basis}</span>
        {pos.changed && <b>本地有改动</b>}
      </div>
      {snippet?.shifted && <p className="editor-error">文件或行号与索引不一致，请重新扫描后核对版本。</p>}
      {compare && (
        <CompareSource project={project} detail={detail} selected={selected} close={() => setCompare(false)} />
      )}
    </section>
  );
}
