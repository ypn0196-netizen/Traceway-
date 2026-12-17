import { DshLink, DshProjects, projectKey } from './dsh';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { promises as fs } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { demoKey, defaultPort, type Action, type Board } from '../shared/model';
import { address } from '../shared/privacy';
import { CaseBook, atomic, readState, type Profile } from './cases';
import { InputError, validate, object } from './input';
import { changes } from './git';
import { splitLog } from './logs';
import { Team, type Channel } from './team';
import { blueprint } from './blueprint';
import { createTools } from './tools';
import { ProjectLibrary, type HistorySource } from './library';
import { briefing } from './briefing';
import { Engineering } from './engineering';
import { ConversationCanvas } from './conversation';
import { createReadStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';

type Playground = typeof import('../../playground/index.mjs');
type Data = Record<string, unknown>;
export interface ServiceOptions {
  root?: string;
  port?: number;
  home?: string;
  assets?: string;
  dsh?: boolean;
  native?: DshProjects;
  channel?: Channel;
  history?: HistorySource;
  demo?: boolean;
}
async function jsonBody(req: IncomingMessage) {
  validate(req.headers['content-type']?.split(';')[0]?.trim() === 'application/json', '请发送 JSON', 415);
  const buffers: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    validate(total <= 96 * 1024, '单次提交上限为 96 KB', 413);
    buffers.push(chunk);
  }
  try {
    return object(JSON.parse(Buffer.concat(buffers).toString()));
  } catch {
    throw new InputError('JSON 格式错误');
  }
}
function send(res: ServerResponse, data: unknown, status = 200) {
  const content = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(content),
  });
  res.end(content);
}
function publicError(res: ServerResponse, error: unknown) {
  if (res.headersSent) {
    res.end();
    return;
  }
  if (error instanceof InputError) send(res, { error: error.message }, error.status);
  else {
    console.warn('[Traceway]', error instanceof Error ? error.message : '请求处理失败');
    send(res, { error: '本地服务处理失败，请检查文件状态或重试。' }, 500);
  }
}
function validSlug(title: unknown) {
  const name = String(title ?? '').trim();
  return name.replace(/[\u0000-\u001f]/g, '').slice(0, 52);
}
export class Traceway {
  readonly engine: Engineering;
  readonly canvas = new ConversationCanvas(this);
  readonly home: string;
  readonly assets: string;
  readonly profiles = new Map<string, Profile>();
  readonly books = new Map<string, CaseBook>();
  readonly teams = new Map<string, Team>();
  readonly libraries = new Map<string, ProjectLibrary>();
  readonly link?: DshLink;
  private registryPoll?: NodeJS.Timeout;
  private ready = new Map<string, Promise<CaseBook>>();
  private live = new Set<ServerResponse>();
  private pulse?: NodeJS.Timeout;
  private lab!: Playground;
  private seq = 1;
  private service = createServer((req, res) => {
    void this.handle(req, res).catch((err) => publicError(res, err));
  });
  private lastExtension = 0;
  private notify?: NodeJS.Timeout;
  private booting = false;
  private seeding?: Promise<void>;
  port = 0;
  defaultProject = demoKey;
  demoFixed = false;
  constructor(readonly options: ServiceOptions = {}) {
    this.home = path.resolve(options.home || process.env.TRACEWAY_HOME || path.join(homedir(), '.traceway'));
    this.assets = options.assets || path.dirname(fileURLToPath(import.meta.url));
    this.engine = new Engineering(this, this.update);
    if (options.native && options.channel)
      this.link = new DshLink(this, options.native, options.channel, this.update);
  }
  get url() {
    return 'http://127.0.0.1:' + this.port;
  }
  private get saved() {
    return path.join(this.home, 'projects.json');
  }
  hasAutoRules(id: string) {
    if (!this.profiles.has(id)) return false;
    return readState<{ autoInject?: boolean }>(path.join(this.home, id + '.work.json'), {}).autoInject === true;
  }
  private update = () => {
    this.seq++;
    if (!this.notify)
      this.notify = setTimeout(() => {
        this.notify = undefined;
        for (const res of this.live) res.write('data: ' + this.seq + '\n\n');
      }, 90);
  };
  async addProject(root: string, title?: string) {
    validate(root && path.isAbsolute(root), '请填写源码目录的绝对路径');
    const resolved = await fs.realpath(root).catch(() => '');
    validate(resolved && (await fs.stat(resolved)).isDirectory(), '目录不存在或无法读取');
    validate(
      path.parse(resolved).root !== resolved && path.relative(resolved, homedir()) !== '',
      '请选择具体项目文件夹',
    );
    validate(path.relative(resolved, this.home) !== '', '源码目录不能直接使用寻迹记录目录。');
    const id = projectKey(resolved);
    const known = this.profiles.get(id);
    if (!known || known.discovered) {
      const records = [...this.profiles.values()]
        .filter((p) => !p.demo && !p.discovered)
        .map(({ id, root, title, demo }) => ({ id, root, title, demo }));
      validate(records.length < 40, '最多可接入 40 个本地项目');
      const profile = { id, title: validSlug(title) || path.basename(resolved), root: resolved, demo: false };
      atomic(this.saved, [...records, profile]);
      if (known) {
        known.discovered = false;
        known.title = profile.title;
        delete known.detached;
      } else this.profiles.set(id, profile);
      this.update();
    }
    await this.book(id);
    return id;
  }
  async book(id: string): Promise<CaseBook> {
    if (!this.profiles.has(id)) this.link?.sync();
    const profile = this.profiles.get(id);
    validate(profile, '找不到项目，请切换项目后重试', 404);
    const loading = this.ready.get(id);
    if (loading) return loading;
    if (this.books.has(id)) return this.books.get(id)!;
    const result = (async () => {
      const book = new CaseBook(profile, this.home, this.update);
      await book.index.refresh().catch((err) => {
        book.index.notices = [err instanceof InputError ? err.message : '索引暂时不可用，可重新扫描。'];
      });
      const team = new Team(book, this.home, this.update, this.options.channel);
      team.routeModel = async (session, goal) => {
        const settings = this.engine.settings(id);
        if (settings.routing) return this.engine.host?.select(session, settings, goal);
      };
      team.onRework = (reason) => this.engine.feedback(id, reason);
      this.teams.set(id, team);
      this.libraries.set(
        id,
        new ProjectLibrary(
          this.teams.get(id)!,
          this.home,
          this.update,
          this.options.history,
          this.options.channel,
        ),
      );
      this.books.set(id, book);
      return book;
    })().finally(() => this.ready.delete(id));
    this.ready.set(id, result);
    return result;
  }
  async start() {
    validate(!this.booting && !this.service.listening, '服务已经启动');
    this.booting = true;
    try {
      const demoRoot = path.join(this.assets, 'playground');
      this.lab = (await import(pathToFileURL(path.join(demoRoot, 'index.mjs')).href)) as Playground;
      this.profiles.set(demoKey, { id: demoKey, title: '星野商城', root: demoRoot, demo: true });
      for (const p of readState<Profile[]>(this.saved, [])) {
        if (/^p-[\da-f]{14}$/.test(p.id) && !p.demo && path.isAbsolute(p.root)) this.profiles.set(p.id, p);
      }
      if (this.options.root) this.defaultProject = await this.addProject(path.resolve(this.options.root));
      else if (this.profiles.size > 1) this.defaultProject = [...this.profiles.keys()].at(-1)!;
      const port = this.options.port ?? defaultPort;
      validate(Number.isInteger(port) && port >= 0 && port <= 65535, '端口无效');
      await new Promise<void>((resolve, reject) => {
        const error = (err: Error) => reject(err);
        this.service.once('error', error);
        this.service.listen(port, '127.0.0.1', () => {
          this.service.off('error', error);
          resolve();
        });
      });
      const addr = this.service.address();
      if (!addr || typeof addr === 'string') throw Error('未绑定本机端口');
      this.port = addr.port;
      if (this.link) {
        const sync = () => {
          try {
            this.link!.sync();
          } catch {
            /* DSH may still be bringing up its workspace registry. */
          }
        };
        sync();
        this.registryPoll = setInterval(sync, 4000);
        this.registryPoll.unref();
      }
      this.pulse = setInterval(() => {
        for (const res of this.live) res.write(': online\n\n');
      }, 20000);
      if (this.defaultProject === demoKey && this.options.demo !== false) await this.ensureDemo();
      return this;
    } catch (err) {
      await this.stop();
      throw err;
    } finally {
      this.booting = false;
    }
  }
  async stop() {
    this.canvas.clear();
    await this.engine.stop();
    clearInterval(this.registryPoll);
    clearInterval(this.pulse);
    clearTimeout(this.notify);
    this.notify = undefined;
    for (const res of this.live) res.end();
    this.live.clear();
    if (this.service.listening) {
      const done = new Promise<void>((resolve) => this.service.close(() => resolve()));
      this.service.closeAllConnections();
      await done;
    }
    for (const library of this.libraries.values()) library.dispose();
    for (const team of this.teams.values()) team.dispose();
    for (const book of this.books.values()) book.flush();
  }
  private ensureDemo() {
    return (this.seeding ??= this.seed().catch((error) => {
      this.seeding = undefined;
      throw error;
    }));
  }
  private async seed() {
    const book = await this.book(demoKey);
    const mark = path.join(this.home, 'played-v1.json');
    if (readState<boolean>(mark, false) || book.list().length) return;
    for (const step of this.lab.firstRun) await this.runLab(step, false);
    book.flush();
    atomic(mark, true);
  }
  private async runLab(scenario: string, fixed: boolean) {
    validate(this.lab.firstRun.includes(scenario), '未知的演练场景');
    const book = await this.book(demoKey);
    const result = await this.lab.runDemo(scenario, this.url, fixed, (event: Data) =>
      book.observe(event, 'demo'),
    );
    this.demoFixed = fixed;
    this.update();
    return result;
  }
  async board(id: string): Promise<Board> {
    this.link?.sync();
    if (id === demoKey && this.options.demo !== false && this.service.listening) await this.ensureDemo();
    const book = await this.book(id);
    return {
      project: book.project,
      revision: this.seq,
      projects: [...this.profiles.values()]
        .filter((p) => !p.detached || p.id === id)
        .map(
          (p) =>
            this.books.get(p.id)?.project ?? {
              ...p,
              title: p.nativeTitle || p.title,
              indexed: 0,
              files: 0,
              routes: 0,
              modified: 0,
              activePages: [],
              notices: [],
            },
        ),
      entries: book.list(),
      rules: book.rules,
      browser: Date.now() - this.lastExtension < 70000,
      demoFixed: this.demoFixed,
      dsh: !!this.options.dsh,
    };
  }
  // Only the owner-checked desktop handler calls this entry. The loopback
  // listener cannot select desktop mode using a URL, header or query string.
  async serveDesktop(req: IncomingMessage, res: ServerResponse) {
    await this.handle(req, res, true).catch((err) => publicError(res, err));
  }
  private async handle(req: IncomingMessage, res: ServerResponse, desktop = false) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    const url = new URL(req.url ?? '/', this.url);
    const prefix = '/traceway/workbench';
    if (desktop) {
      validate(this.port && this.service.listening, '寻迹尚未启动，请检查本机端口。', 503);
      validate(url.pathname.startsWith(prefix + '/'), '页面不存在', 404);
    } else {
      validate(
        req.headers.host === '127.0.0.1:' + this.port || req.headers.host === 'localhost:' + this.port,
        '仅支持本机访问',
        403,
      );
    }
    const route = desktop ? url.pathname.slice(prefix.length) : url.pathname;
    const q = url.searchParams;
    const origin = req.headers.origin;
    const extension = !!origin && /^chrome-extension:\/\/[a-p]{32}$/.test(origin);
    const captureRoute = ['/api/observe', '/api/coverage', '/api/targets'].includes(route);
    const post = req.method === 'POST';
    validate(post || req.method === 'GET', '不支持的请求方式', 405);
    if (desktop) {
      res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    } else if (extension) {
      validate(captureRoute, '扩展只能写入观测或读取项目名称', 403);
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    } else if (route.startsWith('/api/') || route === '/stream') {
      validate(
        (!origin || origin === 'http://' + req.headers.host) &&
          !['cross-site', 'same-site'].includes(req.headers['sec-fetch-site'] ?? ''),
        '请从本地工作台访问',
        403,
      );
    }
    if (route === '/stream' && !post) {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', Connection: 'keep-alive' });
      this.live.add(res);
      res.write('data: ' + this.seq + '\n\n');
      res.on('close', () => this.live.delete(res));
      return;
    }
    const body = post ? await jsonBody(req) : {};
    if (route.startsWith('/api/dsh/')) {
      if (!this.link && route === '/api/dsh/catalog' && !post)
        return send(res, {
          enabled: false,
          items: [],
          sessions: [],
          actions: [],
          companion: false,
          message: '当前独立运行。使用 DSH 版即可连接原生项目和会话。',
        });
      validate(this.link, '请在 DSH 版中操作。', 503);
      const project = q.get('project') ?? '';
      if (route === '/api/dsh/catalog' && !post) return send(res, await this.link.directory(project));
      if (route === '/api/dsh/manage' && post) return send(res, await this.link.manage(body));
      if (route === '/api/dsh/deliver' && post) return send(res, await this.link.deliver(project, body));
      if (route === '/api/dsh/receipt' && !post)
        return send(res, this.link.receipt(project, q.get('id') ?? ''));
      if (route === '/api/dsh/messages' && !post) {
        const session = q.get('session') ?? '';
        const target = await this.link.target(session);
        validate(target.id === project, '此会话不在当前项目中。', 409);
        const before = q.has('before') ? Number(q.get('before')) : undefined;
        validate(before === undefined || (Number.isSafeInteger(before) && before > 0), '会话页码无效。');
        return send(res, await this.link.native.read(this.profiles.get(project)!.root, session, before));
      }
      throw new InputError('无效的 DSH 操作', 404);
    }
    if (route === '/api/session-target' && post) {
      validate(typeof body.session === 'string' && body.session.length < 150, '会话编号无效');
      if (this.link) return send(res, await this.link.target(body.session));
      const root = await this.options.history?.directory?.(body.session);
      validate(root, '当前 DSH 会话没有可用的项目目录。', 404);
      const profile = [...this.profiles.values()]
        .filter((p) => {
          if (p.demo) return false;
          const rel = path.relative(p.root, root);
          return !rel || (rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel));
        })
        .sort((a, b) => b.root.length - a.root.length)[0];
      return send(res, { id: profile?.id, root });
    }
    if (route === '/api/targets' && post) {
      this.link?.sync();
      if (extension) this.lastExtension = Date.now();
      return send(res, {
        project: this.defaultProject,
        projects: [...this.profiles.values()]
          .filter((p) => !p.detached)
          .map(({ id, title, demo, nativeTitle }) => ({ id, title: nativeTitle || title, demo })),
      });
    }
    if (route === '/api/project' && post) {
      validate(typeof body.root === 'string', '需要本地源码目录');
      const id = await this.addProject(body.root.trim().replace(/^"(.*)"$/, '$1'), validSlug(body.title));
      this.defaultProject = id;
      return send(res, { id });
    }
    const sample = this.lab.serve(req.method ?? 'GET', route, body);
    if (sample) return send(res, sample.body, sample.status);
    if (route.startsWith('/api/')) {
      const id = q.get('project') || this.defaultProject;
      const book = await this.book(id);
      if (route === '/api/briefing' && post) return send(res, await briefing(this, id, true));
      const ticket = q.get('id') ?? '';
      const team = this.teams.get(id)!;
      const library = this.libraries.get(id)!;
      if (route.startsWith('/api/engineering/')) {
        validate(desktop, '请从 DSH 客户端的寻迹工具打开。', 403);
        const action = route.slice('/api/engineering/'.length);
        validate(
          !book.profile.detached && post === ['configure', 'run', 'stop'].includes(action),
          '不支持的工程操作。',
          405,
        );
        if (action === 'file') {
          const asset = await this.engine.asset(id, q.get('id') || '', q.get('name') || '');
          const image = asset.file.kind === 'png';
          res.setHeader('Content-Type', image ? 'image/png' : 'application/octet-stream');
          res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
          if (!image || q.has('download'))
            res.setHeader('Content-Disposition', 'attachment; filename="' + asset.file.name + '"');
          res.setHeader('Content-Length', asset.file.bytes);
          await pipeline(createReadStream(asset.path), res);
          return;
        }
        return send(res, await this.engine.api(id, action, body, q));
      }
      if (route === '/api/library' && !post) return send(res, library.index());
      if (route === '/api/search-chats' && !post) return send(res, library.find(q.get('q') || ''));
      if (route === '/api/thread' && !post) return send(res, library.thread(ticket));
      if (route === '/api/conversations' && post) return send(res, await library.conversation(body));
      if (route === '/api/requirements' && post) return send(res, library.create(body));
      if (route === '/api/requirement' && !post) return send(res, library.requirement(ticket));
      if (route === '/api/requirement' && post) return send(res, await library.modify(ticket, body));
      if (route === '/api/architecture' && !post) return send(res, blueprint(book));
      if (route === '/api/tool' && post) {
        const tool = createTools(Promise.resolve(this), id).find((t) => t.name === body.name);
        validate(tool, '未知的工具', 404);
        const value = await tool.execute(object(body.args));
        return send(res, { value, isError: value.startsWith('Traceway · ') });
      }
      if (route === '/api/mcp-config' && !post) {
        return send(res, {
          command: 'node',
          args: [path.join(this.assets, 'mcp.mjs'), '--project', id, '--port', String(this.port)],
        });
      }
      if (route === '/api/studio' && !post) return send(res, team.dashboard());
      if (route === '/api/instructions' && post) return send(res, team.configure(body));
      if (route === '/api/prepare' && post) return send(res, await team.preview(body));
      if (route === '/api/tasks' && post) return send(res, await team.create(body));
      if (route === '/api/task' && !post) return send(res, team.find(ticket));
      if (route === '/api/task-files' && post) return send(res, await team.compare(ticket));
      if (route === '/api/assignment' && !post)
        return send(res, { prompt: team.prompt(ticket, q.get('role')) });
      if (route === '/api/team' && post) {
        if (body.action === 'message') return send(res, team.message(ticket, body, true));
        if (body.action === 'claim') return send(res, team.claim(ticket, body.role, body.owner));
        if (body.action === 'submit') return send(res, team.submit(ticket, body.role, body.runId, body.result));
        return send(res, await team.command(ticket, body));
      }
      if (route === '/api/board' && !post) return send(res, await this.board(id));
      if (route === '/api/detail' && !post) return send(res, book.detail(ticket, q.get('sample') || undefined));
      if (route === '/api/lookup' && !post) {
        const results = book.index.search(q.get('q') ?? '');
        const at = results[Number(q.get('preview'))];
        if (!q.has('preview')) return send(res, results);
        validate(at, '索引已变化，请再次搜索', 404);
        return send(res, await book.index.snippet(at.file, at.line, 4));
      }
      if (route === '/api/anchor' && post) {
        validate(
          body.remove === true || (typeof body.file === 'string' && Number.isInteger(body.line)),
          '无效的源码位置',
        );
        return send(
          res,
          await book.anchor(
            ticket,
            body.remove === true ? undefined : { file: String(body.file), line: Number(body.line) },
          ),
        );
      }
      if ((route === '/api/source' || route === '/api/changes') && !post) {
        const detail = book.detail(ticket, q.get('sample') || undefined);
        const pos = detail.locations[Number(q.get('location'))];
        validate(pos, '当前事件没有此源码位置', 404);
        const source = await book.index.snippet(pos.file, pos.line, q.get('expand') === '1' ? 28 : 5);
        if (route === '/api/changes') {
          validate(!book.profile.demo, '演练项目不读取仓库记录');
          return send(
            res,
            await changes(
              book.profile.root,
              source.file,
              source.at,
              q.get('mode') === 'commit' ? 'commit' : 'working',
            ),
          );
        }
        return send(res, source);
      }
      if (route === '/api/refresh' && post) {
        await book.index.refresh();
        this.update();
        return send(res, book.project);
      }
      if (route === '/api/observe' && post) {
        if (extension) this.lastExtension = Date.now();
        const channel = extension
          ? 'extension'
          : body.channel === 'paste'
            ? 'paste'
            : body.channel === 'manual'
              ? 'manual'
              : 'cli';
        return send(res, book.observe(body, channel));
      }
      if (route === '/api/import' && post) {
        validate(typeof body.text === 'string' && body.text.trim(), '请粘贴构建日志或报错原文');
        const blocks = splitLog(body.text, true);
        validate(blocks.length, '没有可导入的报错内容');
        const ids = new Set<string>();
        for (const block of blocks) {
          const result = book.observe({ ...block, page: body.page }, 'paste');
          if (result.id) ids.add(result.id);
        }
        return send(res, { id: [...ids][0], tickets: ids.size, events: blocks.length });
      }
      if (route === '/api/coverage' && post) {
        if (extension) this.lastExtension = Date.now();
        book.seen(address(body.page));
        return send(res, { ok: true });
      }
      if (route === '/api/action' && post) return send(res, book.act(ticket, body as unknown as Action));
      if (route === '/api/rule' && post) return send(res, book.rule(body.rule, body.remove === true));
      if (route === '/api/clear' && post) {
        validate(body.confirm === book.profile.id, '项目不一致，已取消清空');
        book.clear();
        return send(res, { ok: true });
      }
      if (route === '/api/lab' && post) {
        validate(book.profile.demo, '演练只能在示例项目运行');
        return send(res, await this.runLab(String(body.scenario), body.fixed === true));
      }
      throw new InputError('接口不存在或请求方式不正确', 404);
    }
    const types: Record<string, string> = {
      '/': 'text/html',
      '/index.html': 'text/html',
      '/app.js': 'text/javascript',
      '/app.css': 'text/css',
      '/mark.svg': 'image/svg+xml',
    };
    validate(!post && Object.hasOwn(types, route), '页面不存在', 404);
    const file = route === '/' ? 'index.html' : route.slice(1);
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; connect-src 'self'; object-src 'none'; frame-ancestors " +
        (desktop ? "'self'" : "'none'") +
        "; base-uri 'none'; form-action 'self'",
    );
    res.setHeader('Content-Type', types[route] + '; charset=utf-8');
    const content = await fs.readFile(path.join(this.assets, 'ui', file));
    if (desktop && file === 'index.html') {
      res.end(
        content.toString().replace('<head>', '<head><meta name="traceway-service" content="' + this.url + '">'),
      );
    } else res.end(content);
  }
}
