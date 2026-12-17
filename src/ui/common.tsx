import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Box, Braces, FileWarning, Globe2, MessageSquareText, Timer, X } from 'lucide-react';
import { kindNames, stageNames, type Kind, type Level, type Stage } from '../shared/model';

export const icons = {
  request: Globe2,
  slow: Timer,
  exception: Braces,
  build: FileWarning,
  resource: FileWarning,
  console: Box,
  feedback: MessageSquareText,
};
export function KindTag({ kind }: { kind: Kind }) {
  const Icon = icons[kind];
  return (
    <span className="kind">
      <Icon size={13} />
      {kindNames[kind]}
    </span>
  );
}
export function Priority({ level }: { level: Level }) {
  return (
    <span className={'priority ' + level}>
      <i />
      <i />
      <i />
      {level}
    </span>
  );
}
export function Status({ stage }: { stage: Stage }) {
  return (
    <span className={'status ' + stage}>
      <i />
      {stageNames[stage]}
    </span>
  );
}
export function when(at: number, full = false) {
  return new Date(at).toLocaleString('zh-CN', {
    month: full ? '2-digit' : undefined,
    day: full ? '2-digit' : undefined,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}
export function age(at: number) {
  const delta = (Date.now() - at) / 1000;
  if (delta < 60) return '刚刚';
  if (delta < 3600) return Math.floor(delta / 60) + ' 分钟前';
  if (delta < 86400) return Math.floor(delta / 3600) + ' 小时前';
  return Math.floor(delta / 86400) + ' 天前';
}
export function fileName(path?: string) {
  return path?.split(/[/\\]/).pop() || '';
}
export function readable(err: unknown) {
  return err instanceof Error ? err.message : '操作失败';
}
export const desktopService = document.querySelector<HTMLMetaElement>('meta[name="traceway-service"]')?.content;
export const serviceOrigin = desktopService || location.origin;
export async function api<T>(
  route: string,
  query: Record<string, string> = {},
  data?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const params = new URLSearchParams(Object.entries(query).filter(([, value]) => !!value));
  const response = await fetch('./api/' + route + '?' + params, {
    signal,
    cache: 'no-store',
    ...(data === undefined
      ? {}
      : {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(desktopService ? { 'X-Traceway-Panel': '1' } : {}),
          },
          body: JSON.stringify(data),
        }),
  });
  const result = await response.json();
  if (!response.ok) throw Error(result.error || '操作失败，请重试');
  return result;
}
export type Feedback = (text: string, type?: 'ok' | 'error') => void;
export async function copy(text: string, toast: Feedback, success = '已复制') {
  try {
    if (!navigator.clipboard) throw Error();
    await navigator.clipboard.writeText(text);
    toast(success);
  } catch {
    const area = document.createElement('textarea');
    area.value = text;
    area.style.cssText = 'position:fixed;left:-2000px;top:0';
    (document.querySelector('dialog[open]') ?? document.body).append(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    toast(ok ? success : '剪贴板不可用，请手动选择文本复制', ok ? 'ok' : 'error');
  }
}
export function download(text: string, file: string) {
  const mime = file.endsWith('.html')
    ? 'text/html'
    : file.endsWith('.json')
      ? 'application/json'
      : file.endsWith('.md')
        ? 'text/markdown'
        : 'text/plain';
  const href = URL.createObjectURL(new Blob([text], { type: mime + ';charset=utf-8' }));
  const a = document.createElement('a');
  a.href = href;
  a.download = file;
  a.click();
  setTimeout(() => URL.revokeObjectURL(href), 1000);
}
export function Modal({
  title,
  children,
  close,
  variant = '',
  busy,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
  variant?: string;
  busy?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    el.querySelector<HTMLElement>('[data-focus]')?.focus();
    return () => el.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className={variant}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
      onClick={(e) => {
        if (!busy && e.target === ref.current) {
          const b = ref.current!.getBoundingClientRect();
          if (e.clientX < b.left || e.clientX > b.right || e.clientY < b.top || e.clientY > b.bottom) close();
        }
      }}
    >
      <div className="modal-head">
        <h2>{title}</h2>
        <button type="button" aria-label="关闭" disabled={busy} className="icon" onClick={close}>
          <X />
        </button>
      </div>
      {children}
    </dialog>
  );
}
export function useAction() {
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const running = useRef(false);
  async function run(action: () => Promise<unknown>) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (err) {
      setError(readable(err));
    } finally {
      running.current = false;
      setBusy(false);
    }
  }
  return { error, busy, run };
}
export function FormError({ error }: { error: string }) {
  return error ? (
    <div role="alert" className="error-text">
      {error}
    </div>
  ) : null;
}
