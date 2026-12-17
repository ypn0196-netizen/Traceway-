/** @jsxRuntime classic */
import * as React from 'react';
import {
  Background,
  ConnectionLineType,
  getNodesBounds,
  getViewportForBounds,
  MarkerType,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  useViewportStore,
  type Connection,
  type OnEdgesChange,
  type OnNodesChange,
  type XYPosition,
} from '@xyflow/react';
import { ChevronDown, Focus, GitFork, ListTree, Minus, Plus } from 'lucide-react';
import type { ActivityState, Actor } from '../shared/conversation';
import { flowTemplates, wouldCycle, type FlowStep } from '../shared/flow';
import type { FlowEditorProps } from './flow-contract';
import { arrangeNodes, edgeKey, nodeHeight, nodeWidth, routeEdges } from './flow-layout';
import {
  Dependency,
  EdgeDetails,
  NodeDetails,
  nodeModel,
  statusNames,
  StepCard,
  type StepEdge,
  type StepNode,
} from './flow-node';

const nodeTypes = { task: StepCard };
const edgeTypes = { dependency: Dependency };
const fitOptions = { padding: { top: '17px', bottom: '42px', x: '7%' } as const, maxZoom: 1 };
const minZoom = 0.16;
const maxZoom = 1.45;
const ariaLabels = {
  'node.a11yDescription.default': '按 Enter 选择节点，使用方向键移动节点。',
  'edge.a11yDescription.default': '按 Enter 查看前置关系。',
  'node.a11yDescription.ariaLiveMessage': ({ x, y }: { x: number; y: number }) => `节点已移到 ${x}，${y}`,
  'handle.ariaLabel': '节点连接端口',
};

type Selection = { type: 'node' | 'edge'; id: string };
type FocusTarget = HTMLElement | SVGElement;
const samePosition = (a: XYPosition | undefined, b: XYPosition | undefined) => a?.x === b?.x && a?.y === b?.y;

function graphSelection(
  target: EventTarget | null,
): { selection: Selection; element: FocusTarget } | undefined {
  if (!(target instanceof Element)) return;
  const node = target.closest<HTMLElement>('.react-flow__node[data-id]');
  if (node?.dataset.id) return { selection: { type: 'node', id: node.dataset.id }, element: node };
  const edge = target.closest<SVGElement>('[data-flow-edge]');
  if (edge?.dataset.flowEdge) return { selection: { type: 'edge', id: edge.dataset.flowEdge }, element: edge };
}

function uniqueKey(template: string, nodes: FlowStep[]) {
  const used = new Set(nodes.map((node) => node.key));
  if (!used.has(template)) return template;
  let serial = 2;
  while (used.has(`${template}_${serial}`)) serial++;
  return `${template}_${serial}`;
}

function addAllowed(template: FlowStep, flow: FlowEditorProps['flow']) {
  return (
    template.template !== 'developer' ||
    (flow.mode === 'development' && !flow.nodes.some((node) => node.template === 'developer'))
  );
}

function stateFor(step: FlowStep, actors: Map<string, Actor>, runState?: ActivityState): ActivityState {
  return actors.get(step.key)?.state || (runState === 'stopped' ? 'stopped' : runState ? 'waiting' : 'ready');
}

function AddNode({ flow, onAdd }: { flow: FlowEditorProps['flow']; onAdd: (template: FlowStep) => void }) {
  const [open, setOpen] = React.useState(false);
  const trigger = React.useRef<HTMLButtonElement>(null);
  const add = (template: FlowStep) => {
    setOpen(false);
    trigger.current?.focus();
    onAdd(template);
  };
  const templates = [...flowTemplates].filter((template) => addAllowed(template, flow));
  const custom = templates.find((template) => template.template === 'custom');
  return (
    <div
      className="tw-flow-add-wrapper"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !open) return;
        event.stopPropagation();
        setOpen(false);
        trigger.current?.focus();
      }}
    >
      <button
        type="button"
        ref={trigger}
        className="tw-flow-add"
        aria-label="添加节点"
        aria-expanded={open}
        disabled={flow.nodes.length >= 12}
        title={flow.nodes.length >= 12 ? '已达到 12 个节点上限' : '添加节点'}
        onClick={() => setOpen(!open)}
      >
        <Plus size={15} />
        <span>添加节点</span>
        <ChevronDown size={12} />
      </button>
      {open && (
        <div className="tw-flow-add-menu" role="group" aria-label="选择节点类型">
          {custom && (
            <button type="button" data-flow-add-template="custom" autoFocus onClick={() => add(custom)}>
              <Plus size={15} />
              <strong>自定义节点</strong>
            </button>
          )}
          {templates
            .filter((template) => template.template !== 'custom')
            .map((template) => (
              <button
                type="button"
                key={template.template}
                data-flow-add-template={template.template}
                onClick={() => add(template)}
              >
                <span>{template.name}</span>
                <small>{template.role}</small>
              </button>
            ))}
        </div>
      )}
    </div>
  );
}

function ViewControls() {
  const { zoomIn, zoomOut } = useReactFlow<StepNode, StepEdge>();
  const zoom = useViewportStore((value) => Math.round(value.transform[2] * 100));
  return (
    <div className="tw-flow-zoom" role="group" aria-label="缩放画布">
      <button
        type="button"
        aria-label="缩小画布"
        title="缩小"
        disabled={zoom <= minZoom * 100}
        onClick={() => void zoomOut({ duration: 130 })}
      >
        <Minus size={15} />
      </button>
      <span aria-label={`缩放 ${zoom}%`}>{zoom}%</span>
      <button
        type="button"
        aria-label="放大画布"
        title="放大"
        disabled={zoom >= maxZoom * 100}
        onClick={() => void zoomIn({ duration: 130 })}
      >
        <Plus size={15} />
      </button>
    </div>
  );
}

function Editor({
  flow,
  onChange,
  actors = [],
  models,
  selections = [],
  runState,
  compact = false,
}: FlowEditorProps) {
  const [selection, setSelection] = React.useState<Selection>();
  const [previews, setPreviews] = React.useState<Map<string, XYPosition>>(new Map());
  const [viewPositions, setViewPositions] = React.useState<Map<string, XYPosition>>(new Map());
  const [notice, setNotice] = React.useState('');
  const editable = !!onChange;
  const { setViewport } = useReactFlow<StepNode, StepEdge>();
  const root = React.useRef<HTMLElement>(null);
  const picker = React.useRef<HTMLSelectElement>(null);
  const stage = React.useRef<HTMLDivElement>(null);
  const frame = React.useRef(0);
  const focusFrame = React.useRef(0);
  const restoreFocusTo = React.useRef<FocusTarget | null>(null);
  const focusInspector = React.useRef(false);
  const currentNodes = React.useRef<StepNode[]>([]);
  const currentViewportSetter = React.useRef(setViewport);

  const fit = React.useCallback((duration: number) => {
    const element = stage.current;
    if (!element?.clientWidth || !element.clientHeight || !currentNodes.current.length) return;
    const bounds = getNodesBounds(currentNodes.current);
    const viewport = getViewportForBounds(
      bounds,
      element.clientWidth,
      element.clientHeight,
      minZoom,
      fitOptions.maxZoom,
      fitOptions.padding,
    );
    void currentViewportSetter.current(viewport, { duration });
  }, []);

  const scheduleFit = React.useCallback(() => {
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      frame.current = requestAnimationFrame(() => fit(180));
    });
  }, [fit]);

  React.useEffect(() => {
    const element = stage.current;
    if (!element) return;
    let width = element.clientWidth,
      height = element.clientHeight;
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return;
      const { width: nextWidth, height: nextHeight } = entry.contentRect;
      if (!nextWidth || !nextHeight || (Math.abs(nextWidth - width) < 32 && Math.abs(nextHeight - height) < 42))
        return;
      width = nextWidth;
      height = nextHeight;
      cancelAnimationFrame(frame.current);
      fit(0);
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame.current);
      cancelAnimationFrame(focusFrame.current);
    };
  }, [fit]);

  const topology = JSON.stringify(flow.nodes.map(({ key, needs }) => ({ key, needs })));
  const vertices = React.useMemo(() => JSON.parse(topology) as { key: string; needs: string[] }[], [topology]);
  const ordered = React.useMemo(() => arrangeNodes(vertices), [vertices]);
  const positions = new Map(
    flow.nodes.map((node) => [
      node.key,
      previews.get(node.key) ||
        (!editable ? viewPositions.get(node.key) : undefined) ||
        node.position ||
        ordered.get(node.key)!,
    ]),
  );
  const positionsJson = JSON.stringify([...positions]);
  const routes = React.useMemo(
    () => routeEdges(vertices, new Map(JSON.parse(positionsJson) as [string, XYPosition][])),
    [vertices, positionsJson],
  );
  const actorsByKey = new Map(
    actors.flatMap((actor) => {
      const key = actor.key || flow.nodes.find((node) => node.name === actor.name)?.key;
      return key ? [[key, actor] as const] : [];
    }),
  );
  const modelsByKey = new Map(selections.map((model) => [model.key, model]));
  const stepsByKey = new Map(flow.nodes.map((step) => [step.key, step]));
  const selectedNode = selection?.type === 'node' ? stepsByKey.get(selection.id) : undefined;
  const done = flow.nodes.filter((step) => actorsByKey.get(step.key)?.state === 'done').length;
  const nodes: StepNode[] = flow.nodes.map((step) => {
    const actor = actorsByKey.get(step.key);
    const model = nodeModel(step, models, modelsByKey.get(step.key), actor);
    const status = stateFor(step, actorsByKey, runState);
    const label = actor?.label || statusNames[status];
    return {
      type: 'task',
      id: step.key,
      position: positions.get(step.key)!,
      width: nodeWidth,
      height: nodeHeight,
      data: { step, status, label, model, editable },
      selected: step.key === selectedNode?.key,
      dragging: previews.has(step.key),
      ariaLabel: `${step.name || '未命名节点'}，${step.role}，${label}，${model}`,
    };
  });
  React.useLayoutEffect(() => {
    currentNodes.current = nodes;
    currentViewportSetter.current = setViewport;
  });

  const edges: StepEdge[] = flow.nodes.flatMap((step) =>
    step.needs.flatMap((source) => {
      const from = stepsByKey.get(source);
      if (!from) return [];
      const id = edgeKey(source, step.key);
      const selected = selection?.type === 'edge' && selection.id === id;
      const related = selectedNode?.key === source || selectedNode?.key === step.key;
      const delivered = actorsByKey.get(source)?.state === 'done';
      return [
        {
          id,
          source,
          target: step.key,
          selected,
          type: 'dependency' as const,
          data: { route: routes.get(id) },
          className: `tw-flow-edge${related || selected ? ' tw-flow-edge-active' : delivered ? ' tw-flow-edge-delivered' : ''}`,
          markerEnd: {
            type: MarkerType.ArrowClosed,
            width: 16,
            height: 16,
            color:
              related || selected
                ? 'var(--tw-flow-accent)'
                : delivered
                  ? 'var(--tc-green)'
                  : 'var(--tw-flow-wire)',
          },
          ariaLabel: `${from.name} → ${step.name}`,
          domAttributes: { 'data-flow-edge': id } as React.SVGAttributes<SVGGElement>,
        },
      ];
    }),
  );
  const selectedEdge = selection?.type === 'edge' ? edges.find((edge) => edge.id === selection.id) : undefined;
  const showInspector = !!(selectedNode || selectedEdge);

  React.useLayoutEffect(() => {
    if (!selection) return;
    if (!showInspector) {
      setSelection(undefined);
      focusInspector.current = false;
      return;
    }
    const inspector = root.current?.querySelector<HTMLElement>('.tw-flow-inspector');
    if (!inspector || !stage.current) return;
    if (focusInspector.current) inspector.focus({ preventScroll: true });
    focusInspector.current = false;
    if (inspector.getBoundingClientRect().top >= stage.current.getBoundingClientRect().bottom - 1) {
      inspector
        .querySelector('.tw-flow-inspector-head')
        ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }, [selection, showInspector]);

  function openInspector(next: Selection, origin?: FocusTarget, moveFocus = false) {
    cancelAnimationFrame(focusFrame.current);
    if (origin) restoreFocusTo.current = origin;
    focusInspector.current = moveFocus;
    setSelection(next);
    setNotice('');
  }

  function closeInspector() {
    setSelection(undefined);
    setNotice('');
    cancelAnimationFrame(focusFrame.current);
    const previous = restoreFocusTo.current;
    restoreFocusTo.current = null;
    focusFrame.current = requestAnimationFrame(() => {
      const target = previous?.isConnected ? previous : picker.current;
      target?.focus();
    });
  }

  function replaceNodes(next: FlowStep[]) {
    onChange?.({ ...flow, nodes: next });
  }

  function updateNode(key: string, changes: Partial<FlowStep>) {
    replaceNodes(flow.nodes.map((node) => (node.key === key ? { ...node, ...changes } : node)));
  }

  function setDependency(source: string, target: string, enabled: boolean) {
    const targetNode = stepsByKey.get(target);
    if (!editable || !targetNode || !stepsByKey.has(source) || targetNode.needs.includes(source) === enabled)
      return;
    if (enabled && wouldCycle(flow.nodes, source, target)) {
      setNotice('这条连线会形成循环依赖。');
      return;
    }
    setNotice('');
    replaceNodes(
      flow.nodes.map((node) => ({
        ...node,
        position: node.position || positions.get(node.key),
        needs:
          node.key !== target
            ? node.needs
            : enabled
              ? [...node.needs, source]
              : node.needs.filter((key) => key !== source),
      })),
    );
    if (!enabled && selectedEdge?.id === edgeKey(source, target)) closeInspector();
  }

  function selectRemoveNode(id: string) {
    if (!editable || flow.nodes.length <= 1) return;
    closeInspector();
    replaceNodes(
      flow.nodes
        .filter((step) => step.key !== id)
        .map((step) => ({
          ...step,
          position: step.position || positions.get(step.key),
          needs: step.needs.filter((key) => key !== id),
        })),
    );
  }

  function addNode(template: FlowStep) {
    if (!editable || flow.nodes.length >= 12 || !addAllowed(template, flow)) return;
    const step = { ...template, key: uniqueKey(template.key, flow.nodes), needs: [] };
    if (flow.nodes.some((node) => node.position)) {
      const existing = [...positions.values()];
      step.position = {
        x:
          (selectedNode && positions.get(selectedNode.key)?.x) ??
          Math.min(0, ...existing.map((position) => position.x)),
        y: Math.max(0, ...existing.map((position) => position.y)) + nodeHeight + 52,
      };
    }
    replaceNodes([...flow.nodes, step]);
    openInspector({ type: 'node', id: step.key }, picker.current || undefined, true);
    scheduleFit();
  }

  function arrange() {
    setPreviews(new Map());
    if (editable) replaceNodes(flow.nodes.map((node) => ({ ...node, position: ordered.get(node.key) })));
    else setViewPositions(ordered);
    scheduleFit();
  }

  const onNodesChange: OnNodesChange<StepNode> = (changes) => {
    const picked = changes.getByType('select').find((change) => change.selected);
    if (picked) setSelection({ type: 'node', id: picked.id });
    const moved = changes.getByType('position');
    if (!moved.length) return;
    const finished = new Map<string, XYPosition>();
    setPreviews((previous) => {
      const next = new Map(previous);
      for (const change of moved) {
        if (change.dragging && change.position) next.set(change.id, change.position);
        else next.delete(change.id);
      }
      return next;
    });
    for (const change of moved) {
      if (!change.dragging && change.position) finished.set(change.id, change.position);
    }
    if (!finished.size) return;
    if (!editable) {
      setViewPositions((previous) => new Map([...previous, ...finished]));
      return;
    }
    const changed = flow.nodes.some(
      (node) =>
        finished.has(node.key) && !samePosition(node.position || ordered.get(node.key), finished.get(node.key)),
    );
    if (changed)
      replaceNodes(
        flow.nodes.map((node) =>
          finished.has(node.key) ? { ...node, position: finished.get(node.key) } : node,
        ),
      );
  };

  const onEdgesChange: OnEdgesChange<StepEdge> = (changes) => {
    const picked = changes.getByType('select').find((change) => change.selected);
    if (picked) setSelection({ type: 'edge', id: picked.id });
  };

  function handleConnect(connection: Connection) {
    setDependency(connection.source, connection.target, true);
  }

  const summary = runState || actors.length ? `${done} / ${nodes.length} 已交付` : `${nodes.length} 个节点`;
  return (
    <section
      className="tw-flow-editor"
      ref={root}
      data-flow-editor
      data-compact={compact || undefined}
      data-readonly={!editable || undefined}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !showInspector || event.defaultPrevented) return;
        event.preventDefault();
        closeInspector();
      }}
    >
      <div className="tw-flow-toolbar">
        <div className="tw-flow-count">
          <GitFork size={16} aria-hidden="true" />
          <select
            ref={picker}
            className="tw-flow-picker"
            aria-label="定位节点"
            title="定位节点"
            value=""
            onChange={(event) => {
              if (event.currentTarget.value)
                openInspector({ type: 'node', id: event.currentTarget.value }, event.currentTarget, true);
            }}
          >
            <option value="">{summary}</option>
            {flow.nodes.map((step) => (
              <option key={step.key} value={step.key}>
                {(step.name || '未命名节点') +
                  (runState
                    ? ` · ${actorsByKey.get(step.key)?.label || statusNames[stateFor(step, actorsByKey, runState)]}`
                    : '')}
              </option>
            ))}
          </select>
        </div>
        <div className="tw-flow-tools" role="group" aria-label="画布工具">
          {editable && <AddNode flow={flow} onAdd={addNode} />}
          <button
            type="button"
            className="tw-flow-icon-button"
            title="自动整理"
            aria-label="自动整理"
            onClick={arrange}
          >
            <ListTree size={16} />
          </button>
          <button
            type="button"
            className="tw-flow-icon-button"
            title="适应画面"
            aria-label="适应画面"
            onClick={scheduleFit}
          >
            <Focus size={17} />
          </button>
        </div>
      </div>
      <div className="tw-flow-content" data-inspecting={showInspector || undefined}>
        <div
          className="tw-flow-stage"
          ref={stage}
          data-flow-stage
          onKeyDownCapture={(event) => {
            const target = graphSelection(event.target);
            if (!target) return;
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault();
              event.stopPropagation();
              openInspector(target.selection, target.element, true);
            }
            if (
              event.key !== 'Delete' ||
              !editable ||
              target.selection.id !== selection?.id ||
              target.selection.type !== selection?.type
            )
              return;
            event.preventDefault();
            if (selectedNode) selectRemoveNode(selectedNode.key);
            else if (selectedEdge) setDependency(selectedEdge.source, selectedEdge.target, false);
          }}
        >
          <ReactFlow<StepNode, StepEdge>
            className="tw-flow-board"
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            fitView
            fitViewOptions={fitOptions}
            minZoom={minZoom}
            maxZoom={maxZoom}
            deleteKeyCode={null}
            multiSelectionKeyCode={null}
            nodesConnectable={editable}
            edgesReconnectable={false}
            selectNodesOnDrag={false}
            nodeDragThreshold={4}
            zoomOnScroll={false}
            zoomActivationKeyCode="Control"
            zoomOnDoubleClick={false}
            autoPanOnConnect={false}
            autoPanOnNodeDrag={false}
            preventScrolling={false}
            connectionLineType={ConnectionLineType.SmoothStep}
            ariaLabelConfig={ariaLabels}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onPaneClick={() => setSelection(undefined)}
            onNodeClick={(event, node) =>
              openInspector({ type: 'node', id: node.id }, graphSelection(event.target)?.element)
            }
            onEdgeClick={(event, edge) =>
              openInspector({ type: 'edge', id: edge.id }, graphSelection(event.target)?.element)
            }
            onConnect={editable ? handleConnect : undefined}
            onConnectStart={() => setNotice('')}
            isValidConnection={({ source, target }) =>
              editable &&
              !!stepsByKey.get(source) &&
              !!stepsByKey.get(target) &&
              !stepsByKey.get(target)?.needs.includes(source) &&
              !wouldCycle(flow.nodes, source, target)
            }
            proOptions={{ hideAttribution: true }}
          >
            <Background gap={17} size={1.1} className="tw-flow-grid" />
          </ReactFlow>
          <ViewControls />
        </div>
        {selectedNode && (
          <NodeDetails
            key={selectedNode.key}
            step={selectedNode}
            nodes={flow.nodes}
            actors={actorsByKey}
            actor={actorsByKey.get(selectedNode.key)}
            state={stateFor(selectedNode, actorsByKey, runState)}
            runState={runState}
            models={models}
            selection={modelsByKey.get(selectedNode.key)}
            onClose={closeInspector}
            onDependency={setDependency}
            onChange={editable ? (changes) => updateNode(selectedNode.key, changes) : undefined}
            onRemove={() => selectRemoveNode(selectedNode.key)}
          />
        )}
        {selectedEdge && (
          <EdgeDetails
            source={stepsByKey.get(selectedEdge.source)!}
            target={stepsByKey.get(selectedEdge.target)!}
            onClose={closeInspector}
            onRemove={
              editable ? () => setDependency(selectedEdge.source, selectedEdge.target, false) : undefined
            }
          />
        )}
      </div>
      {notice && (
        <div className="tw-flow-notice" role="status">
          {notice}
        </div>
      )}
    </section>
  );
}

export function FlowEditor(props: FlowEditorProps) {
  return (
    <ReactFlowProvider>
      <Editor {...props} />
    </ReactFlowProvider>
  );
}
