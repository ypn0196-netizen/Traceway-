/** @jsxRuntime classic */
import * as React from 'react';
import {
  BaseEdge,
  getSmoothStepPath,
  Handle,
  Position,
  useViewportStore,
  type Edge,
  type EdgeProps,
  type Node,
  type NodeProps,
  type XYPosition,
} from '@xyflow/react';
import {
  Bot,
  Check,
  ChevronRight,
  Circle,
  CircleAlert,
  Clock3,
  Code2,
  FilePenLine,
  GitFork,
  Link2Off,
  LoaderCircle,
  ScanSearch,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import type { ActivityState, Actor } from '../shared/conversation';
import type { ProfileChoice } from '../shared/engineering';
import { wouldCycle, type FlowSelection, type FlowStep } from '../shared/flow';
import { roundedRoute } from './flow-layout';

export const statusNames: Record<ActivityState, string> = {
  busy: '执行中',
  ready: '待启动',
  waiting: '等待中',
  attention: '需处理',
  done: '已完成',
  stopped: '已停止',
};
const statusIcons = {
  busy: LoaderCircle,
  ready: Circle,
  waiting: Clock3,
  attention: CircleAlert,
  done: Check,
  stopped: Square,
};

function shortModelLabel(model: string) {
  const separator = /\s+\/\s+/.exec(model);
  if (separator) return model.slice(separator.index + separator[0].length).trim() || model;
  if (!model.includes(' ') && model.includes('/')) return model.split('/').pop() || model;
  return model;
}

type StepData = { step: FlowStep; status: ActivityState; label: string; model: string; editable: boolean };
export type StepNode = Node<StepData, 'task'>;
export type StepEdge = Edge<{ route?: XYPosition[] }, 'dependency'>;

function State({ state, label }: { state: ActivityState; label: string }) {
  const Icon = statusIcons[state];
  return (
    <span className="tw-flow-state" data-state={state} title={label}>
      <Icon size={11} aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}

function StepGlyph({ template, size = 15 }: { template: string; size?: number }) {
  if (template === 'developer') return <Code2 size={size} aria-hidden="true" />;
  if (['author', 'editor', 'final'].includes(template)) return <FilePenLine size={size} aria-hidden="true" />;
  if (['inspector', 'verifier', 'critic', 'researcher', 'quality', 'performance', 'privacy'].includes(template))
    return <ScanSearch size={size} aria-hidden="true" />;
  return <GitFork size={size} aria-hidden="true" />;
}

export const StepCard = React.memo(function StepCard({ data, selected, isConnectable }: NodeProps<StepNode>) {
  const { step, status, label, model, editable } = data;
  const write = step.template === 'developer';
  const detail = useViewportStore((v) =>
    v.transform[2] < 0.56 ? 'mini' : v.transform[2] < 0.9 ? 'small' : 'full',
  );
  return (
    <div
      className="tw-flow-card"
      data-detail={detail}
      data-flow-node={step.key}
      data-selected={selected || undefined}
      data-state={status}
      data-write={write || undefined}
    >
      <Handle
        type="target"
        position={Position.Top}
        isConnectable={isConnectable}
        title={editable ? '接收前置节点的结果' : '前置输入'}
      />
      <div className="tw-flow-card-head">
        <span className="tw-flow-glyph">
          <StepGlyph template={step.template} />
        </span>
        <div className="tw-flow-identity">
          <strong title={step.name}>{step.name || '未命名节点'}</strong>
          <span title={step.role}>{step.role}</span>
        </div>
        <State state={status} label={label} />
      </div>
      <p className="tw-flow-card-task" title={step.goal}>
        {step.goal || '填写节点任务'}
      </p>
      <div className="tw-flow-card-foot">
        <span className="tw-flow-card-model" data-flow-model-label title={model}>
          <Bot size={13} aria-hidden="true" />
          <span>{shortModelLabel(model)}</span>
        </span>
        {write && (
          <span className="tw-flow-write" title="写入隔离副本">
            写副本
          </span>
        )}
      </div>
      <Handle
        type="source"
        position={Position.Bottom}
        isConnectable={isConnectable}
        title={editable ? '拖向后续节点的顶端' : '后续输出'}
      />
    </div>
  );
});

export const Dependency = React.memo(function Dependency(props: EdgeProps<StepEdge>) {
  const { id, data, markerEnd, sourceX, sourceY, targetX, targetY } = props;
  const route = data?.route;
  const path = route
    ? roundedRoute([{ x: sourceX, y: sourceY }, ...route, { x: targetX, y: targetY }])
    : getSmoothStepPath(props)[0];
  return <BaseEdge id={id} path={path} markerEnd={markerEnd} interactionWidth={18} />;
});

export function nodeModel(step: FlowStep, models: ProfileChoice[], selection?: FlowSelection, actor?: Actor) {
  const actual = actor?.model || step.model || selection?.model;
  if (actual && selection?.model === actual && selection.label) return selection.label;
  if (actual) return models.find((choice) => choice.id === actual)?.label || actual;
  return step.tier === 'strong' ? '自动 · 综合判断' : '自动 · 轻量';
}

type DetailsProps = {
  step: FlowStep;
  nodes: FlowStep[];
  actor?: Actor;
  actors: Map<string, Actor>;
  state: ActivityState;
  runState?: ActivityState;
  models: ProfileChoice[];
  selection?: FlowSelection;
  onClose: () => void;
  onChange?: (record: Partial<FlowStep>) => void;
  onDependency: (source: string, target: string, enabled: boolean) => void;
  onRemove: () => void;
};

function showResult({ actor, actors, state, step, nodes }: DetailsProps) {
  const unready = nodes.filter(
    (node) => step.needs.includes(node.key) && actors.get(node.key)?.state !== 'done',
  );
  const waiting =
    state === 'waiting' &&
    (actor?.question ||
      actor?.detail ||
      (unready.length ? `等待 ${unready.map((node) => node.name).join('、')} 交付` : '等待调度启动'));
  const result =
    actor?.detail && actor.detail !== actor.duty && actor.detail !== waiting && actor.detail !== actor.question
      ? actor.detail
      : undefined;
  return (
    <>
      {waiting && (
        <div className="tw-flow-waiting" data-flow-waiting>
          <Clock3 size={14} aria-hidden="true" />
          <div>{waiting}</div>
        </div>
      )}
      {actor?.question && actor.question !== waiting && (
        <div className="tw-flow-waiting" data-flow-waiting>
          <CircleAlert size={14} aria-hidden="true" />
          <div>{actor.question}</div>
        </div>
      )}
      {(result || !!actor?.files?.length) && (
        <section className="tw-flow-result" data-flow-result aria-label="节点结果">
          <strong>{state === 'busy' ? '当前进展' : '节点结果'}</strong>
          {result && <div>{result}</div>}
          {!!actor?.files?.length && (
            <ul>
              {actor.files.map((file, index) => (
                <li key={index}>{file}</li>
              ))}
            </ul>
          )}
        </section>
      )}
      {actor?.elapsed !== undefined && (
        <span className="tw-flow-muted">用时 {(actor.elapsed / 1000).toFixed(1)} 秒</span>
      )}
    </>
  );
}

export function NodeDetails(props: DetailsProps) {
  const { step, nodes, actor, state, runState, models, selection, onChange, onClose, onDependency, onRemove } =
    props;
  const write = step.template === 'developer';
  const modelChoice = !step.model || selection?.model === step.model ? selection : undefined;
  const alternatives = nodes.filter((node) => node.key !== step.key);
  return (
    <aside className="tw-flow-inspector" aria-label="节点详情" data-flow-inspector={step.key} tabIndex={-1}>
      <div className="tw-flow-inspector-head">
        <span className="tw-flow-glyph" data-write={write || undefined}>
          <StepGlyph template={step.template} />
        </span>
        <div className="tw-flow-identity">
          <strong>{step.name || '未命名节点'}</strong>
          <span>
            {step.role} · {actor?.access || (write ? '写入隔离副本' : '只读')}
          </span>
        </div>
        <button
          type="button"
          className="tw-flow-icon-button"
          aria-label="关闭节点详情"
          title="关闭"
          onClick={onClose}
        >
          <X size={16} />
        </button>
      </div>
      <div className="tw-flow-inspector-body">
        {onChange ? (
          <>
            <label>
              节点名称
              <input
                data-flow-name
                aria-label="节点名称"
                value={step.name}
                maxLength={120}
                onChange={(event) => onChange({ name: event.target.value })}
              />
            </label>
            <label>
              角色
              <input
                aria-label="角色"
                value={step.role}
                maxLength={120}
                onChange={(event) => onChange({ role: event.target.value })}
              />
            </label>
            <label>
              节点任务
              <textarea
                data-flow-task
                aria-label="节点任务"
                value={step.goal}
                rows={3}
                maxLength={2400}
                onChange={(event) => onChange({ goal: event.target.value })}
              />
            </label>
            <label>
              模型
              <select
                data-flow-model
                aria-label="节点模型"
                value={step.model || ''}
                onChange={(event) => onChange({ model: event.target.value || undefined })}
              >
                <option value="">{`自动分配 · ${step.tier === 'strong' ? '综合判断' : '轻量'}`}</option>
                {step.model && !models.some((model) => model.id === step.model) && (
                  <option value={step.model}>{nodeModel(step, models, selection)}</option>
                )}
                {models.map((model) => (
                  <option key={model.id} value={model.id}>
                    {model.label}
                  </option>
                ))}
              </select>
            </label>
            {modelChoice && (
              <div className="tw-flow-model-reason">
                <Bot size={14} aria-hidden="true" />
                <div>
                  <strong>{modelChoice.label || modelChoice.model}</strong>
                  {modelChoice.reason && <div>{modelChoice.reason}</div>}
                </div>
              </div>
            )}
            <fieldset className="tw-flow-dependencies">
              <legend>等待这些节点交付</legend>
              {alternatives.length ? (
                alternatives.map((node) => {
                  const checked = step.needs.includes(node.key);
                  const blocked = !checked && wouldCycle(nodes, node.key, step.key);
                  return (
                    <label
                      key={node.key}
                      className="tw-flow-dependency-option"
                      title={blocked ? '此连接会形成循环依赖' : undefined}
                    >
                      <input
                        data-flow-prerequisite={node.key}
                        type="checkbox"
                        checked={checked}
                        disabled={blocked}
                        onChange={(event) => onDependency(node.key, step.key, event.target.checked)}
                      />
                      <span>{node.name || '未命名节点'}</span>
                    </label>
                  );
                })
              ) : (
                <span className="tw-flow-muted">没有其他节点</span>
              )}
            </fieldset>
            <button
              type="button"
              className="tw-flow-danger"
              aria-label="删除节点"
              disabled={nodes.length <= 1}
              title={nodes.length <= 1 ? '至少保留一个节点' : '删除节点及其连线'}
              onClick={onRemove}
            >
              <Trash2 size={14} />
              删除节点
            </button>
          </>
        ) : (
          <>
            <div className="tw-flow-inspector-status">
              <State state={state} label={actor?.label || statusNames[state]} />
            </div>
            {showResult(props)}
            <section className="tw-flow-fact">
              <strong>节点任务</strong>
              <div>{step.goal}</div>
            </section>
            <section className="tw-flow-fact">
              <strong>{actor || runState ? '分配模型' : '模型'}</strong>
              <div>{nodeModel(step, models, selection, actor)}</div>
              {selection?.reason && <span className="tw-flow-muted">{selection.reason}</span>}
            </section>
            {!!step.needs.length && (
              <section className="tw-flow-fact">
                <strong>前置节点</strong>
                <div>
                  {alternatives
                    .filter((node) => step.needs.includes(node.key))
                    .map((node) => node.name)
                    .join('、')}
                </div>
              </section>
            )}
          </>
        )}
      </div>
    </aside>
  );
}

export function EdgeDetails({
  source,
  target,
  onClose,
  onRemove,
}: {
  source: FlowStep;
  target: FlowStep;
  onClose: () => void;
  onRemove?: () => void;
}) {
  return (
    <aside className="tw-flow-inspector" aria-label="连线详情" tabIndex={-1}>
      <div className="tw-flow-inspector-head">
        <span className="tw-flow-glyph">
          <GitFork size={16} />
        </span>
        <div className="tw-flow-identity">
          <strong>前置关系</strong>
        </div>
        <button
          type="button"
          className="tw-flow-icon-button"
          aria-label="关闭连线详情"
          title="关闭"
          onClick={onClose}
        >
          <X size={16} />
        </button>
      </div>
      <div className="tw-flow-inspector-body">
        <div className="tw-flow-edge-names">
          <strong>{source.name}</strong>
          <ChevronRight size={15} aria-label="先于" />
          <strong>{target.name}</strong>
        </div>
        <p className="tw-flow-muted">
          {target.name}在{source.name}交付后开始执行。
        </p>
        {onRemove && (
          <button type="button" className="tw-flow-danger" aria-label="断开连线" onClick={onRemove}>
            <Link2Off size={14} />
            断开连线
          </button>
        )}
      </div>
    </aside>
  );
}
