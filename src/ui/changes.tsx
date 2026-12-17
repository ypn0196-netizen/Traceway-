import { useEffect, useState } from 'react';
import { GitCommitHorizontal, GitCompare } from 'lucide-react';
import type { Changes, Detail } from '../shared/model';
import { api, Modal, readable } from './common';

export function CompareSource({
  project,
  detail,
  selected,
  close,
}: {
  project: string;
  detail: Detail;
  selected: number;
  close: () => void;
}) {
  const file = detail.locations[selected]!;
  const [mode, switchTo] = useState<Changes['mode']>(file.changed ? 'working' : 'commit');
  const [data, load] = useState<Changes>(),
    [error, fail] = useState('');
  useEffect(() => {
    const ctrl = new AbortController();
    fail('');
    load(undefined);
    void api<Changes>(
      'changes',
      { project, id: detail.id, sample: detail.event.uid, location: String(selected), mode },
      undefined,
      ctrl.signal,
    )
      .then((d) => {
        if (!ctrl.signal.aborted) load(d);
      })
      .catch((e) => {
        if (!ctrl.signal.aborted) fail(readable(e));
      });
    return () => ctrl.abort();
  }, [project, detail.id, detail.event.uid, selected, mode]);
  return (
    <Modal title="代码变更对照" variant="compare-source" close={close}>
      <div className="form-stack">
        <div className="line-title">
          <GitCompare />
          <code>
            {file.file}:{file.line}
          </code>
        </div>
        <div className="segments">
          <button aria-pressed={mode === 'working'} onClick={() => switchTo('working')}>
            工作区与 HEAD
          </button>
          <button aria-pressed={mode === 'commit'} onClick={() => switchTo('commit')}>
            最近一次文件提交
          </button>
        </div>
        {data?.commit && (
          <div className="commit-line">
            <GitCommitHorizontal />
            <code>{data.commit.hash}</code>
            <span>{data.commit.title}</span>
            <small>{data.commit.date}</small>
          </div>
        )}
        {data?.parts ? (
          <>
            <div className="diff-caption">
              <span>{data.near ? '当前行落在变更或上下文内' : '距离当前行最近的变更'}</span>
              <small>{data.parts} 处改动</small>
              <code className="green">+{data.plus}</code>
              <code className="red">−{data.minus}</code>
            </div>
            <div className="editor-body diff-body" tabIndex={0} aria-label="文件差异">
              <div className="code-grid">
                {data.lines.map((l, i) => (
                  <div
                    key={i}
                    className={'code-line diff-' + l.kind + (l.newNo === file.line ? ' current' : '')}
                  >
                    <span className="line-no">{l.oldNo}</span>
                    <span className="line-no">{l.newNo}</span>
                    <span className="sign">{l.kind === 'add' ? '+' : l.kind === 'remove' ? '−' : ' '}</span>
                    <code>{l.text}</code>
                  </div>
                ))}
              </div>
            </div>
            <p className="helper">
              {data.truncated && '已截取附近 96 行。'}
              仅展示最接近当前行号的一段。行号可能随版本变化，邻近改动不能直接证明问题原因。
            </p>
          </>
        ) : (
          <p className={error ? 'error-text' : 'helper'}>{error || data?.why || '正在读取 Git 记录…'}</p>
        )}
      </div>
    </Modal>
  );
}
