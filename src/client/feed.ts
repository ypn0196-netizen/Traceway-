import type { CanvasPage, ConversationView, ChatPlan, FlowDelivery } from '../shared/conversation';
import type { FlowSpec } from '../shared/flow';

export type ClientAction = 'launch-plan' | 'dismiss-plan' | 'stop-activity';
interface Display {
  value?: ConversationView;
  problem?: string;
  pending?: string;
  page: CanvasPage;
  inline: boolean;
  edit?: { base: string; flow: FlowSpec; undo: FlowSpec[]; redo: FlowSpec[] };
  selectedRun?: string;
}
export interface Pane {
  active(): { kind: string } | undefined;
  isExpanded(): boolean;
  toggleExpanded(): void;
  commandTarget?(el: null): { sessionId: string } | undefined;
  openTab(kind: string, opts?: { revealIfOpened: boolean }): void;
}
export const tabKind = 'traceway-canvas';

export class Feed {
  private watchers = new Set<() => void>();
  private active?: AbortController;
  private timer?: ReturnType<typeof setTimeout>;
  private refreshSoon?: ReturnType<typeof setTimeout>;
  private draftTimer?: ReturnType<typeof setTimeout>;
  private retries = 0;
  private seen = '';
  private force = false;
  private busy = false;
  private generation = 0;
  private closed = false;
  private initiated = Date.now();
  private view: Display = { page: 'progress', inline: false };
  private readonly url: string;
  constructor(
    readonly session: string,
    private pane: () => Pane | undefined,
  ) {
    this.url = '/traceway/companion?session=' + encodeURIComponent(session) + '&canvas=1';
  }
  snapshot = () => this.view;
  private patch(data: Partial<Display>) {
    this.view = { ...this.view, ...data };
    for (const cb of this.watchers) cb();
  }
  private schedule(ms: number) {
    clearTimeout(this.timer);
    if (this.closed || !this.watchers.size || document.hidden) return;
    this.timer = setTimeout(() => void this.refresh(), ms);
  }
  private visibility = () => {
    if (document.hidden) {
      clearTimeout(this.timer);
      this.active?.abort();
    } else this.wake();
  };
  watch = (fn: () => void) => {
    if (this.closed) return () => {};
    this.watchers.add(fn);
    if (this.watchers.size === 2) this.wake();
    if (this.watchers.size === 1) {
      document.addEventListener('visibilitychange', this.visibility);
      window.addEventListener('focus', this.wake);
      this.wake();
    }
    return () => {
      this.watchers.delete(fn);
      if (!this.watchers.size) this.release();
    };
  };
  private release() {
    clearTimeout(this.timer);
    clearTimeout(this.refreshSoon);
    clearTimeout(this.draftTimer);
    this.active?.abort();
    document.removeEventListener('visibilitychange', this.visibility);
    window.removeEventListener('focus', this.wake);
  }
  dispose() {
    this.closed = true;
    this.release();
    this.watchers.clear();
    this.view = { page: 'progress', inline: false };
  }
  get idle() {
    return this.watchers.size === 0 && !this.busy;
  }
  wake = () => {
    clearTimeout(this.refreshSoon);
    this.refreshSoon = setTimeout(() => void this.refresh(), 95);
  };
  submitted = () => {
    this.wake();
    clearTimeout(this.draftTimer);
    this.draftTimer = setTimeout(this.wake, 950);
  };
  open = (page: CanvasPage = this.view.page, explicit = true) => {
    const right = this.pane();
    try {
      const active = right?.commandTarget?.(null);
      if (active && active.sessionId !== this.session) return;
      this.patch({ page });
      const narrow = window.innerWidth < 768;
      if (!right || narrow) {
        // Native narrow sidebars take over the screen. Keep the composer usable.
        this.patch({ inline: true });
      } else {
        const already = right.active()?.kind === tabKind && right.isExpanded();
        if (!already && (explicit || !right.isExpanded())) right.openTab(tabKind, { revealIfOpened: true });
        this.patch({ inline: false });
      }
      this.wake();
    } catch {
      this.patch({ page, inline: true });
    }
  };
  collapse = () => {
    this.patch({ inline: false });
    const right = this.pane();
    try {
      const active = right?.commandTarget?.(null);
      if (active && active.sessionId !== this.session) return;
      if (right?.isExpanded() && right.active()?.kind === tabKind) right.toggleExpanded();
    } catch {
      /* A host without a dock still provides the in-chat view. */
    }
  };
  select = (page: CanvasPage) => this.patch({ page });
  selectRun = (selectedRun: string) => this.patch({ selectedRun });
  async delivery(id: string, signal: AbortSignal) {
    const project = this.view.value?.project;
    const r = await fetch(this.url + '&delivery=' + encodeURIComponent(id), {
      credentials: 'same-origin',
      cache: 'no-store',
      signal,
    });
    if (!r.ok) throw Error('此交付已不在当前会话的可用记录中。');
    const result = (await r.json()) as FlowDelivery;
    if (!project || project !== this.view.value?.project || this.closed || result.id !== id)
      throw Error('会话已变化，请重新查看。');
    return result;
  }
  edit = (base: string, flow: FlowSpec, old?: FlowSpec) => {
    const prev = this.view.edit;
    const undo = old ? [...(prev?.undo || []).slice(-23), old] : [];
    this.patch({ edit: { base, flow, undo, redo: [] } });
  };
  reset = () => this.patch({ edit: undefined });
  history = (direction: 'undo' | 'redo') => {
    const edit = this.view.edit;
    const chosen = edit?.[direction].at(-1);
    if (!edit || !chosen) return;
    const opposite = direction === 'undo' ? 'redo' : 'undo';
    this.patch({
      edit: {
        ...edit,
        flow: chosen,
        [direction]: edit[direction].slice(0, -1),
        [opposite]: [...edit[opposite], edit.flow],
      },
    });
  };
  async save(flow: FlowSpec, expected: string) {
    const data = this.view.value;
    if (this.closed || !data?.project || this.busy) throw Error('当前会话不可用或正在保存，请稍后再试。');
    this.busy = true;
    this.patch({ pending: 'saving' });
    try {
      const r = await fetch(this.url, {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json', 'X-Traceway-UI': '1', 'X-Traceway-Action': 'save-flow' },
        body: JSON.stringify({ project: data.project, expected, flow }),
        signal: AbortSignal.timeout(28000),
      });
      const result = (await r.json()) as { ok: boolean; plan: ChatPlan; error?: string };
      if (!r.ok || !result.ok || !result.plan) throw Error(result.error || '保存未完成。');
      if (this.closed || this.view.value?.project !== data.project) return;
      this.generation++;
      const current = this.view.edit;
      this.patch({
        value: { ...this.view.value, plan: result.plan },
        edit: current && current.flow !== flow ? { ...current, base: result.plan.id } : undefined,
        selectedRun: undefined,
      });
    } finally {
      this.busy = false;
      this.patch({ pending: undefined });
      this.wake();
    }
  }
  private accept(data: ConversationView) {
    const signal = data.focus;
    const first = !this.view.value;
    const previous = this.view.value;
    const reset = previous?.project !== undefined && previous.project !== data.project;
    if (!reset && !data.models && previous?.models) data.models = previous.models;
    this.patch({
      value: data,
      problem: undefined,
      ...(reset ? { page: 'progress', inline: false, edit: undefined, selectedRun: undefined } : {}),
      ...(!previous?.draft && data.draft && !data.activities.length && !data.plan && first
        ? { page: 'draft' }
        : {}),
    });
    if (signal && this.seen !== signal.event) {
      this.seen = signal.event;
      // Returning to an old chat must not replay its last request to open a tab.
      if (signal.at >= this.initiated - 1000 && Date.now() - signal.at < 30000) {
        if (signal.page === 'hide') this.collapse();
        else this.open(signal.page);
      }
    }
  }
  private async refresh() {
    if (this.closed || !this.watchers.size || document.hidden) return;
    if (this.active) {
      this.force = true;
      return;
    }
    clearTimeout(this.timer);
    const ctrl = (this.active = new AbortController());
    const generation = this.generation;
    const timeout = setTimeout(() => ctrl.abort(), 8000);
    try {
      const catalog = this.watchers.size > 1 || this.view.inline;
      const res = await fetch(this.url + (catalog ? '&models=1' : ''), {
        credentials: 'same-origin',
        cache: 'no-store',
        signal: ctrl.signal,
      });
      if (this.closed || ctrl.signal.aborted) return;
      if (res.status === 403 || res.status === 404 || res.status === 409) {
        this.patch({
          value: undefined,
          edit: undefined,
          selectedRun: undefined,
          problem: '此会话的项目资料暂不可用，聊天可照常使用。',
          page: 'progress',
        });
        this.retries++;
        return;
      }
      if (!res.ok || !res.headers.get('content-type')?.includes('application/json')) throw Error();
      const data = (await res.json()) as ConversationView;
      if (
        this.closed ||
        this.active !== ctrl ||
        ctrl.signal.aborted ||
        !this.watchers.size ||
        generation !== this.generation
      )
        return;
      if (data.session !== this.session || !Array.isArray(data.activities) || !Array.isArray(data.evidence))
        throw Error();
      this.retries = 0;
      this.accept(data);
    } catch {
      if (!this.closed && !document.hidden && this.watchers.size) {
        this.retries++;
        this.patch({ problem: '进度连接中断，显示上次记录。' });
      }
    } finally {
      clearTimeout(timeout);
      if (this.active === ctrl) this.active = undefined;
      const busy = this.view.value?.activities.some((a) => a.state === 'busy');
      this.schedule(
        this.force
          ? 180
          : this.retries
            ? Math.min(25000, 2400 * this.retries)
            : busy
              ? 1250
              : this.watchers.size > 1 || this.view.inline
                ? 2800
                : 6800,
      );
      this.force = false;
    }
  }
  async act(action: ClientAction, id: string) {
    if (this.closed || this.busy || !id) return;
    this.busy = true;
    this.patch({ pending: id });
    try {
      const r = await fetch(this.url + '&id=' + encodeURIComponent(id), {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { 'X-Traceway-UI': '1', 'X-Traceway-Action': action },
        signal: AbortSignal.timeout(12000),
      });
      const result = await r.json();
      if (!r.ok || !result.ok)
        throw Error(typeof result.error === 'string' ? result.error : '操作未确认，请核对最新进度。');
      this.generation++;
      if ((action === 'launch-plan' || action === 'dismiss-plan') && this.view.value?.plan?.id === id) {
        this.patch({ value: { ...this.view.value, plan: undefined }, selectedRun: result.id, edit: undefined });
      }
      return true;
    } catch (e) {
      throw Error(
        e instanceof Error && !/fetch|timeout|json|aborted/i.test(e.message)
          ? e.message
          : '尚未收到确认，请先核对最新状态。',
      );
    } finally {
      this.busy = false;
      if (!this.closed) {
        this.patch({ pending: undefined });
        this.wake();
      }
    }
  }
}
