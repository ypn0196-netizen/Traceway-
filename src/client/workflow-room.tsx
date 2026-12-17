/** @jsxRuntime classic */
import * as React from 'react';
import {
  ChevronDown,
  ChevronUp,
  CornerUpLeft,
  CornerUpRight,
  PencilLine,
  Plus,
  Save,
  Play,
  Square,
  Copy,
  X,
} from 'lucide-react';
import type { Activity, ConversationView, FlowDelivery } from '../shared/conversation';
import { defaultFlow, flowWaves, validateFlow, type FlowMode, type FlowSpec } from '../shared/flow';
import { modes } from '../shared/experts';
import type { Feed } from './feed';
import { FlowEditor } from './flow-editor';

function validateDraft(flow: FlowSpec) {
  if (flow.goal.trim().length < 2) return '请先填写流程目标。';
  try {
    validateFlow(flow);
    return '';
  } catch (e) {
    return (e as Error).message;
  }
}
function useStable<T>(value: T) {
  const sig = JSON.stringify(value);
  const ref = React.useRef({ sig, value });
  if (ref.current.sig !== sig) ref.current = { sig, value };
  return ref.current.value;
}
const kinds = ['development', 'planning', 'review', 'writing'] as const;
function Settings({
  flow,
  change,
  close,
}: {
  flow: FlowSpec;
  change?: (f: FlowSpec) => void;
  close: () => void;
}) {
  return (
    <div className="tc-config">
      <div className="tc-row">
        <strong>{change ? '目标与验收' : '流程说明'}</strong>
        <button type="button" aria-label="关闭流程设置" onClick={close}>
          <X size={15} />
        </button>
      </div>
      <label>
        交付目标
        <textarea
          rows={2}
          aria-label="流程目标"
          value={flow.goal}
          readOnly={!change}
          placeholder="例如，写一份支付失败后的重试指南"
          maxLength={2400}
          onChange={(e) => change?.({ ...flow, goal: e.target.value })}
        />
      </label>
      <label>
        验收条件
        <textarea
          rows={2}
          aria-label="流程验收条件"
          value={flow.acceptance}
          readOnly={!change}
          placeholder="说明你如何判断已完成"
          maxLength={1800}
          onChange={(e) => change?.({ ...flow, acceptance: e.target.value })}
        />
      </label>
      <button type="button" className="tc-main" onClick={close}>
        回到流程
      </button>
    </div>
  );
}
function permission(flow: FlowSpec) {
  return flow.nodes.some((n) => n.template === 'developer')
    ? '仅实现节点能写独立副本，原项目不变'
    : flow.mode === 'review'
      ? '只读 · 会参考可用的差异摘要'
      : '只读 · 不改项目';
}
function Delivery({ id, feed, close }: { id: string; feed: Feed; close: () => void }) {
  const [result, show] = React.useState<FlowDelivery>();
  const [status, say] = React.useState('');
  React.useEffect(() => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);
    let active = true;
    feed
      .delivery(id, controller.signal)
      .then((v) => {
        if (active) show(v);
      })
      .catch(() => {
        if (active) say('本次交付暂不可用，请核对连接或记录。');
      })
      .finally(() => clearTimeout(timeout));
    return () => {
      active = false;
      controller.abort();
      clearTimeout(timeout);
    };
  }, [id, feed]);
  return (
    <div className="tc-config tc-final" role="region" aria-label="本次交付">
      <div className="tc-row">
        <strong>{result?.partial ? '部分交付' : '本次交付'}</strong>
        <button type="button" aria-label="关闭交付内容" onClick={close}>
          <X size={15} />
        </button>
      </div>
      {!result && !status && <div className="tc-meta">正在读取公开交付…</div>}
      {result && (
        <>
          <div className="tc-summary">{result.note}</div>
          {result.parts.map((p, i) => (
            <section key={i}>
              <div className="tc-caption">{p.role}</div>
              <div className="tc-doc">{p.text}</div>
            </section>
          ))}
          <button
            type="button"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(result.parts.map((p) => p.text).join('\n\n'));
                say('已复制交付正文。');
              } catch {
                say('请选中正文手动复制。');
              }
            }}
          >
            复制交付正文
          </button>
        </>
      )}
      {status && <div role="status">{status}</div>}
    </div>
  );
}
function pickRun(list: Activity[], selected?: string) {
  const graphs = list.filter((item) => item.flow);
  return (
    graphs.find((a) => a.id === selected) ||
    graphs.find((a) => a.state === 'busy') ||
    [...graphs].sort((a, b) => b.updated - a.updated)[0]
  );
}
export function WorkflowRoom({
  feed,
  v,
  stale,
  compact,
}: {
  feed: Feed;
  v: ConversationView;
  stale: boolean;
  compact: boolean;
}) {
  const { edit, pending, selectedRun } = React.useSyncExternalStore(feed.watch, feed.snapshot, feed.snapshot);
  const [config, configure] = React.useState(false);
  const [warn, warning] = React.useState('');
  const [cancel, ask] = React.useState('');
  const [delivery, showDelivery] = React.useState('');
  const [disclose, expand] = React.useState(false);
  const [start] = React.useState(() => defaultFlow('development'));
  const ready = v.plan;
  const runs = v.activities.filter((a) => a.flow);
  const live = ready || edit ? undefined : pickRun(runs, selectedRun);
  const frozen = !!live;
  const blank = !edit && !ready && !live;
  const raw = edit?.flow || ready?.flow || live?.flow || start;
  const flow = useStable(raw);
  const models = useStable(v.models || []);
  const selected = useStable(
    (ready?.selections || []).filter((s) => {
      const node = flow.nodes.find((n) => n.key === s.key);
      const old = ready?.flow.nodes.find((n) => n.key === s.key);
      return (
        !!node &&
        !!old &&
        node.model === old.model &&
        node.tier === old.tier &&
        node.template === old.template &&
        node.goal === old.goal
      );
    }),
  );
  const actors = useStable(live?.actors);
  const revision = edit?.base || ready?.id || '';
  const conflict = edit !== undefined && edit.base !== (ready?.id || '');
  const issue = frozen ? '' : validateDraft(flow);
  const group = live?.id || edit?.base || ready?.id || 'local';
  const options = !!pending;
  const saving = pending === 'saving';
  const writer = flow.nodes.some((n) => n.template === 'developer');
  const replace = (next: FlowSpec) => {
    warning('');
    ask('');
    feed.edit(edit?.base ?? ready?.id ?? '', next, flow);
  };
  const change = React.useCallback(
    (next: FlowSpec) => {
      const state = feed.snapshot();
      if (state.pending) return;
      warning('');
      ask('');
      feed.edit(
        state.edit?.base ?? state.value?.plan?.id ?? '',
        next,
        state.edit?.flow || state.value?.plan?.flow || start,
      );
    },
    [feed, start],
  );
  const active = live?.actors.filter((a) => a.state === 'busy') || [];
  const done = live?.actors.filter((a) => a.state === 'done') || [];
  const stopping = cancel === live?.id;
  const duplicate = () => {
    if (!live?.flow) return;
    const next = structuredClone(live.flow);
    if (live.kind === 'team') {
      next.mode = 'planning';
      next.nodes = next.nodes.map((n) => ({ ...n, template: 'custom', model: undefined }));
    }
    feed.edit('', next);
    warning('已复制到草稿。保存编排后才能再次启动。');
    ask('');
  };
  const save = async () => {
    if (issue) {
      warning(issue);
      if (!flow.goal.trim()) configure(true);
      return;
    }
    warning('');
    try {
      await feed.save(flow, revision);
      configure(false);
    } catch (e) {
      warning((e as Error).message || '未保存，请重试。');
    }
  };
  const run = async (action: 'launch-plan' | 'stop-activity' | 'dismiss-plan', key: string) => {
    if (options) return;
    warning('');
    try {
      await feed.act(action, key);
      ask('');
      configure(false);
      expand(false);
    } catch (e) {
      warning((e as Error).message);
    }
  };
  let levels = 0;
  try {
    levels = flowWaves(flow.nodes).length;
  } catch {
    /* Shown by the validator below. */
  }
  const count = flow.nodes.length;
  const modelKinds = new Set((ready?.selections || []).map((o) => o.model).filter(Boolean)).size;
  const stopped = live?.state === 'stopped';
  React.useEffect(() => {
    showDelivery('');
    ask('');
    configure(false);
    expand(false);
  }, [group]);
  const reset = () => {
    feed.reset();
    configure(false);
    ask('');
    warning('');
  };
  return (
    <section className={'tc-room' + (compact ? ' tc-room-compact' : '')} aria-label="工作流编排">
      <div className="tc-room-head">
        <div className="tc-row">
          <div className="tc-row tc-scope">
            {!live ? (
              <select
                aria-label="流程模板"
                value={flow.mode}
                disabled={options}
                onChange={(e) => replace(defaultFlow(e.target.value as FlowMode, flow.goal, flow.acceptance))}
              >
                {kinds.map((k) => (
                  <option key={k} value={k}>
                    {modes[k]}
                  </option>
                ))}
              </select>
            ) : runs.length > 1 ? (
              <select
                aria-label="查看运行记录"
                value={live.id}
                onChange={(e) => feed.selectRun(e.target.value)}
              >
                {runs.map((r, i) => (
                  <option key={r.id} value={r.id}>
                    {i + 1} · {r.title.slice(0, 25)}
                  </option>
                ))}
              </select>
            ) : (
              <strong>{live.kind === 'team' ? '协作任务' : modes[flow.mode]}</strong>
            )}
            <span className="tc-state" data-state={stale ? 'attention' : live?.state || 'ready'}>
              {stale
                ? '上次记录'
                : live
                  ? live.label
                  : edit
                    ? '待保存'
                    : ready?.needsPreview
                      ? '已保存'
                      : ready
                        ? '尚未启动'
                        : '模板草稿'}
            </span>
          </div>
          <div className="tc-row tc-history">
            {live ? (
              <>
                <button
                  type="button"
                  onClick={duplicate}
                  disabled={options || live.state === 'busy'}
                  title="将这次的节点和连线复制到新草稿"
                >
                  <Copy size={13} />
                  重新编排
                </button>
                <button
                  type="button"
                  onClick={() => {
                    feed.edit('', defaultFlow('development'));
                    configure(true);
                    warning('');
                  }}
                  disabled={options || live.state === 'busy'}
                >
                  <Plus size={15} />
                  新建流程
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  aria-label="撤销"
                  title="撤销上一步编排"
                  disabled={!edit?.undo.length || options}
                  onClick={() => feed.history('undo')}
                >
                  <CornerUpLeft size={15} />
                </button>
                <button
                  type="button"
                  aria-label="重做"
                  title="重做"
                  disabled={!edit?.redo.length || options}
                  onClick={() => feed.history('redo')}
                >
                  <CornerUpRight size={15} />
                </button>
                {edit && (
                  <button type="button" disabled={options} onClick={reset}>
                    {ready ? '还原' : '取消编辑'}
                  </button>
                )}
                {!edit && ready && (
                  <button type="button" disabled={options} onClick={() => void run('dismiss-plan', ready.id)}>
                    取消预览
                  </button>
                )}
              </>
            )}
          </div>
        </div>
        {blank || (!live && !ready) ? (
          <div className="tc-goal-line">
            <input
              type="text"
              className="tc-goal-input"
              aria-label="填写流程目标"
              value={flow.goal}
              placeholder="在聊天中说出目标，或在这里填写"
              onChange={(e) => change({ ...flow, goal: e.target.value })}
              maxLength={2400}
            />
            <button type="button" onClick={() => configure(true)}>
              验收
            </button>
          </div>
        ) : (
          <button
            type="button"
            className="tc-flow-title"
            title={flow.goal}
            aria-label="查看目标与验收"
            onClick={() => configure(!config)}
          >
            <span>{flow.goal || '填写流程目标'}</span>
            {live ? <ChevronDown size={14} /> : <PencilLine size={14} />}
          </button>
        )}
        {live && (
          <div className="tc-flow-meta">
            {done.length} / {count} 已交付
            {active.length ? ' · ' + active.map((v) => v.name).join('、') + '执行中' : ''} · {live.location}
          </div>
        )}
      </div>
      <div className="tc-room-middle">
        <FlowEditor
          key={group}
          flow={flow}
          onChange={frozen ? undefined : change}
          actors={actors}
          models={models}
          selections={selected}
          runState={live?.state}
          compact={compact}
        />
        {live && delivery === live.id && <Delivery id={live.id} feed={feed} close={() => showDelivery('')} />}
        {config && <Settings flow={flow} change={frozen ? undefined : change} close={() => configure(false)} />}
        {disclose && (
          <div className="tc-config tc-policy">
            <div className="tc-row">
              <strong>执行范围</strong>
              <button type="button" aria-label="关闭执行范围" onClick={() => expand(false)}>
                <X size={14} />
              </button>
            </div>
            <div>
              {permission(flow)}。每个节点使用独立会话，按连线接收上游公开结果，最多同时运行 3
              个。每个会话可能产生多次计费请求。
            </div>
            {flow.acceptance && <div>验收条件 · {flow.acceptance}</div>}
            {writer && <div>写入仅发生在独立文本副本，需另行核对补丁和实际测试。</div>}
            {edit && (
              <div className="tc-meta">保存编排后会再次匹配模型。每个节点都可改选当前 DSH 目录中的模型。</div>
            )}
            {selected.map((s) => (
              <div className="tc-routing" key={s.key}>
                <strong>{flow.nodes.find((n) => n.key === s.key)?.role}</strong> · {s.label}
                <small>{s.reason}</small>
              </div>
            ))}
          </div>
        )}
      </div>
      <div className="tc-room-foot">
        {conflict && <div role="alert">聊天已生成另一个版本。当前编辑还在本地，请先还原查看新版本。</div>}
        {warn && <div role="alert">{warn}</div>}
        {live ? (
          <div className="tc-row">
            <span className="tc-bottom-caption">
              {stopping
                ? '确认停止此流程？已交付的结果和文件会保留。'
                : live.outcome || (stopped ? '已有结果保留。' : '选择节点查看任务、模型和交付记录。')}
            </span>
            {live.hasDelivery && !stale && (
              <button
                type="button"
                className="tc-main"
                onClick={() => {
                  configure(false);
                  showDelivery(live.id);
                }}
              >
                查看交付
              </button>
            )}
            {live.canStop &&
              (stopping ? (
                <div className="tc-row">
                  <button type="button" onClick={() => ask('')}>
                    取消
                  </button>
                  <button
                    type="button"
                    className="tc-negative"
                    disabled={stale || options}
                    onClick={() => void run('stop-activity', live.id)}
                  >
                    确认停止
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  className="tc-negative"
                  disabled={stale || options}
                  onClick={() => ask(live.id)}
                >
                  <Square size={12} />
                  停止流程
                </button>
              ))}
          </div>
        ) : (
          <div className="tc-row">
            <div className="tc-foot-hints">
              <button type="button" className="tc-hint-button" onClick={() => expand(!disclose)}>
                {count} 个节点 · {levels} 层{!edit && modelKinds ? ' · ' + modelKinds + ' 种模型' : ''}
                {disclose ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
              </button>
              <div>
                {ready && !edit
                  ? ready.needsPreview
                    ? '请先重新核对模型和执行范围'
                    : ready.executable
                      ? (writer ? '仅写副本' : '只读') + ' · 可能产生模型费用'
                      : '当前宿主仅预览，无法启动'
                  : issue && flow.goal
                    ? issue
                    : '拖动节点底部的圆点，连到下一步。'}
              </div>
            </div>
            {ready?.needsPreview && !edit ? (
              <button type="button" className="tc-main" disabled={options || stale} onClick={() => void save()}>
                重新预览
              </button>
            ) : ready && !edit ? (
              <button
                type="button"
                className="tc-main"
                disabled={options || stale || !ready.executable}
                onClick={() => void run('launch-plan', ready.id)}
              >
                <Play size={13} />
                {pending === ready.id ? '处理中…' : '确认启动 ' + count + ' 个会话'}
              </button>
            ) : (
              <button
                type="button"
                className="tc-main"
                onClick={() => void save()}
                disabled={stale || options || conflict || (!flow.goal.trim() && !edit)}
              >
                <Save size={14} />
                {saving ? '正在保存…' : '保存编排'}
              </button>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
