import { endpoint, matchesFor, pageSite, type Status } from './config';

const node = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const button = (id: string) => node<HTMLButtonElement>(id);
const project = node<HTMLSelectElement>('project'),
  toggle = button('toggle'),
  mark = button('mark');
const error = (err: unknown) => {
  node('status').textContent = err instanceof Error ? err.message : String(err);
};
const request = async (op: string, fields: Record<string, unknown> = {}) => {
  const data = await chrome.runtime.sendMessage({ op, ...fields });
  if (data?.error) throw Error(data.error);
  return data;
};
let tab: chrome.tabs.Tab,
  site = '',
  status: Status,
  bound: string | undefined;
function open(ticket?: string, id = project.value) {
  const params = new URLSearchParams();
  if (id) params.set('p', id);
  if (ticket) params.set('i', ticket);
  void chrome.tabs.create({ url: endpoint(status.config.port) + '/#' + params.toString() });
}
function display() {
  const connected = status.connected;
  const allowed = !!site && site !== endpoint(status.config.port);
  node('signal').textContent = connected ? '本机在线' : '本机离线';
  node('signal').classList.toggle('on', connected);
  node('site').textContent = site ? new URL(site).host : '请打开普通网页';
  node('live').textContent = bound ? '● 采集中' : '未开启';
  node('live').classList.toggle('on', !!bound);
  node<HTMLInputElement>('port').value = String(status.config.port);
  const message = !allowed
    ? '请切换到需要排查的业务页面。'
    : !connected
      ? '请先在电脑上启动 Traceway，或在下方修改连接端口。'
      : status.waiting
        ? '有 ' + status.waiting + ' 条现场暂存于浏览器会话，将在本机服务恢复时重试。'
        : bound
          ? '已绑定当前网站。现在可以重现问题，刷新后会自动恢复采集。'
          : '首次开启时需要允许访问当前网站。';
  node('status').textContent = message;
  toggle.textContent =
    bound && (!project.value || bound === project.value)
      ? '停止本站采集'
      : bound
        ? '更换关联项目'
        : '开启本站采集';
  toggle.classList.toggle('primary', !bound || bound !== project.value);
  toggle.disabled = !allowed || (!bound && (!connected || !project.value));
  mark.disabled = !bound || project.value !== bound;
  project.disabled = !connected;
  const rows = status.recent.filter((r) => r.site === site && r.project === project.value);
  node('recent').replaceChildren();
  button('dismiss').hidden = !rows.length;
  for (const r of rows.slice(0, 5)) {
    const el = document.createElement('button'),
      id = document.createElement('b'),
      text = document.createElement('span');
    id.textContent = r.id ?? '';
    text.textContent = r.title;
    el.title = r.title;
    el.append(id, text);
    el.onclick = () => open(r.id, r.project);
    node('recent').append(el);
  }
  if (!rows.length) {
    const empty = document.createElement('small');
    empty.textContent = bound
      ? '等待当前网站出现错误，或主动标记一个元素。'
      : '开启采集后，这里会显示本次会话的问题。';
    node('recent').append(empty);
  }
}
async function load() {
  status = (await request('status')) as Status;
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  tab = tabs[0]!;
  site = pageSite(tab?.url);
  bound = status.config.sites[site];
  project.replaceChildren();
  for (const item of status.projects)
    project.add(new Option(item.title + (item.demo ? ' · 演练' : ''), item.id));
  if (!status.projects.length) project.add(new Option(bound || '等待本机服务', bound || ''));
  const selected = [bound, status.config.project, status.current].find(
    (id) => id && status.projects.some((p) => p.id === id),
  );
  if (selected) project.value = selected;
  display();
}
project.onchange = display;
toggle.onclick = async () => {
  const next = bound && (!project.value || bound === project.value) ? '' : project.value;
  toggle.disabled = true;
  try {
    if (next && !(await chrome.permissions.request({ origins: [matchesFor(site)] })))
      throw Error('未获得当前网站的访问许可');
    await request('configure', { tab: tab.id, site, project: next });
    await load();
  } catch (err) {
    toggle.disabled = false;
    error(err);
  }
};
mark.onclick = async () => {
  try {
    const result = await request('mark', { tab: tab.id });
    if (result?.ok) window.close();
    else error('请刷新目标网页后再试。');
  } catch {
    error('页面尚未连接，请刷新后重试。');
  }
};
button('dismiss').onclick = () => void request('dismiss', { site }).then(load).catch(error);
button('workspace').onclick = () => open();
document.querySelector('form')!.onsubmit = (event) => {
  event.preventDefault();
  void request('port', { port: node<HTMLInputElement>('port').value })
    .then(load)
    .catch(error);
};
void load().catch(error);
