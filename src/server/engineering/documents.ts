import { parse as parseYaml } from 'yaml';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { validate, object, InputError } from '../input';
import { blueprint } from '../blueprint';
import { projectArea, workNames } from '../../shared/work';
import { briefing } from '../briefing';
import { exportSpec, type SpecContent } from '../../shared/discovery';
import { readPrd, parseCommunity } from './connectors';
import {
  git,
  gitChecked,
  readLocal,
  safeText,
  num,
  localPath,
  hash,
  restrictPath,
  likelySecret,
} from './local';
import type { JobContext } from './types';
import { underneath } from '../dsh';
const line = (value: string) => safeText(value, 620).replace(/\s+/g, ' ').trim();
const unique = (s: string[]) => [...new Set(s.filter(Boolean))];
const mdText = (v: string) =>
  line(v)
    .replace(/([\\<>\[\]`*_])/g, '\\$1')
    .replace(/!\s*\\\[/g, '\\!\\[');
const taskPrefix = /^(?:[-*+•]\s*|\d{1,3}[.、)）]\s*)(?:\[[ xX]\]\s*)?/;
function cells(row: string) {
  return row
    .replace(/^\||\|$/g, '')
    .split('|')
    .map((v) => line(v.replace(/\*\*/g, '')));
}
export function splitDocument(input: string, subject = ''): SpecContent {
  const rows = input
    .slice(0, 65000)
    .replace(/\r/g, '')
    .split('\n')
    .map((t) => t.trim())
    .filter(Boolean);
  const explicit = rows.find((t) => /^#\s+/.test(t))?.replace(/^#\s+/, '');
  const first = rows[0] || '';
  const listed = taskPrefix.test(first) || first.startsWith('|') || /(?:→|=>)/.test(first);
  const title = line(
    subject ||
      explicit ||
      (listed ? '导入的需求' : first.replace(/^#{1,6}\s+/, '').replace(/^(?:标题|需求名称)[：:]\s*/, '')),
  ).slice(0, 95);
  validate(title && rows.length, '没有可拆解的文字。');
  type Part = 'goal' | 'checks' | 'limits' | 'pain' | 'people' | 'other';
  let area: Part = 'goal',
    hasHeading = false,
    code = false,
    partial = false;
  const groups: Record<Part, string[]> = { goal: [], checks: [], people: [], limits: [], pain: [], other: [] };
  const tasks: { title: string; goal: string; acceptance: string; id: string }[] = [];
  const add = (v: string, check = '') => {
    const goal = line(v);
    if (!goal) return;
    const existing = tasks.find((t) => t.goal === goal);
    if (existing) {
      if (check)
        existing.acceptance = unique([existing.acceptance, line(check)])
          .join('；')
          .slice(0, 1100);
      return;
    }
    tasks.push({ title: goal.slice(0, 76), goal, acceptance: line(check), id: randomUUID() });
  };
  const addGoal = (v: string) => {
    const [goal, check] = v.split(/\s*(?:→|=>|[；;，,]?\s*(?:验收(?:标准|条件)?|通过条件)[：:])\s*/, 2);
    if (goal) {
      groups.goal.push(goal);
      add(goal, check);
    }
  };
  const sections: [RegExp, Part][] = [
    [/^(?:验收(?:方式|条件|标准)?|通过条件|测试标准|acceptance(?: criteria)?|测试要点|验证方式)$/i, 'checks'],
    [/^(?:限制|不做|排除|范围|非目标|约束(?:条件)?|边界|不在范围内|constraints?|out of scope)$/i, 'limits'],
    [
      /^(?:目标|需求(?:描述|清单)?|任务(?:拆解|清单)?|功能(?:点|需求|列表|清单)?|核心功能|用户故事|需求范围|实施内容|requirements?|tasks?|features?|goals?)$/i,
      'goal',
    ],
    [/^(?:使用者|用户|目标用户|适用人群|users?)$/i, 'people'],
    [/^(?:痛点|背景|业务背景|问题|现状|background)$/i, 'pain'],
    [/^(?:备注|附录|参考资料|链接|变更记录|参考|术语|风险)$/i, 'other'],
  ];
  let table: { task: number; check: number } | undefined;
  for (const [idx, original] of rows.entries()) {
    if (/^(?:```|~~~)/.test(original)) {
      code = !code;
      continue;
    }
    if (code || /^#\s+/.test(original) || /^<!--/.test(original)) continue;
    if (/^〔文档较长/.test(original)) {
      partial = true;
      continue;
    }
    if (original.startsWith('|') && original.endsWith('|')) {
      const cols = cells(original);
      if (cols.every((s) => /^:?-+:?$/.test(s))) continue;
      const task = cols.findIndex((s) =>
        /^(?:功能|任务|需求|工作项|标题|描述|目标|task|feature|requirement)$/i.test(s),
      );
      if (task >= 0) {
        table = { task, check: cols.findIndex((s) => /验收|通过条件|acceptance/i.test(s)) };
        continue;
      }
      if (table && cols[table.task]) {
        groups.goal.push(cols[table.task]!);
        add(cols[table.task]!, cols[table.check]);
      }
      continue;
    }
    table = undefined;
    const heading = /^#{2,6}\s+/.test(original);
    const cleaned = original
      .replace(/^#{1,6}\s*/, '')
      .replace(taskPrefix, '')
      .replace(/\*\*/g, '')
      .replace(/^[一二三四五六七八九十]+[、.]\s*/, '')
      .trim();
    if (!cleaned || /^[-—|: ]+$/.test(cleaned)) continue;
    const split = /^([^：:]{1,28})(?:[：:]\s*(.*))?$/.exec(cleaned);
    const section = split && sections.find(([re]) => re.test(split[1]!.trim()))?.[1];
    if (section && split) {
      const content = line(split[2] || '');
      if (!content) {
        area = section;
        hasHeading = true;
        continue;
      }
      if (section === 'goal') {
        area = 'goal';
        addGoal(content);
        continue;
      }
      if (section === 'checks' && area === 'goal' && tasks.length > 0) {
        const prev = tasks.at(-1)!;
        prev.acceptance = unique([prev.acceptance, content]).join('；').slice(0, 1100);
      } else groups[section].push(content);
      continue;
    }
    if (idx === 0 && rows.length > 1 && !listed && (cleaned === title || original === title)) continue;
    const value = line(cleaned);
    if (heading) area = 'goal';
    if (area === 'goal' && (taskPrefix.test(original) || heading || hasHeading || /→|=>/.test(value)))
      addGoal(value);
    else groups[area].push(value);
  }
  if (!tasks.length) for (const t of (groups.goal.join('。') || title).split(/[。；;\n]+/)) add(line(t));
  if (!tasks.length) add(title);
  const checks = unique(groups.checks);
  const field = (k: Part) => unique(groups[k]).join('\n');
  const slices = tasks
    .slice(0, 16)
    .map((t, i) => ({
      ...t,
      acceptance:
        t.acceptance ||
        (checks.length === tasks.length ? checks[i] : checks.join('；'))?.slice(0, 800) ||
        '待确认 · 请补充如何验证「' + t.title + '」。',
    }));
  const warnings = [
    tasks.length > 16 ? '共 ' + tasks.length + ' 项，已保留前 16 项，请将其余内容拆成下一份需求。' : '',
    input.length > 65000 || partial ? '文档较长，部分内容未导入，请核对来源文件。' : '',
    code ? '检测到未闭合的代码块，请检查原始 Markdown。' : '',
  ].filter(Boolean);
  return {
    title,
    plain: (field('goal') || title).slice(0, 500),
    people: field('people').slice(0, 1200) || '待确认',
    pain: field('pain').slice(0, 1600) || '待确认',
    result: (field('goal') || title).slice(0, 2500),
    limits: field('limits').slice(0, 1300) || '待确认',
    checks:
      unique([...checks, ...slices.filter((v) => !v.acceptance.startsWith('待确认')).map((v) => v.acceptance)])
        .join('\n')
        .slice(0, 1800) || '待确认',
    questions: warnings.join('\n'),
    slices,
  };
}
export async function prd(c: JobContext) {
  const text = await readPrd(c),
    doc = splitDocument(text, String(c.fields.title || ''));
  const r = c.report;
  r.table = {
    headers: ['分工', '目标', '通过条件'],
    rows: doc.slices.map((s) => [s.title, s.goal, s.acceptance]),
  };
  const missing = doc.slices.filter((s) => s.acceptance.startsWith('待确认')).length;
  r.metrics = [
    { label: '任务', value: String(doc.slices.length) },
    { label: '待补验收', value: String(missing) },
  ];
  r.text =
    doc.title +
    '\n' +
    doc.plain +
    '\n\n' +
    [doc.questions, missing ? '请在需求工坊补充具体通过条件。' : '已有初步验收条件，请核对后确认。']
      .filter(Boolean)
      .join('\n');
  if (c.fields.save === true) {
    const stored = c.library.create({ title: doc.title, idea: doc.plain });
    const updated = await c.library.modify(stored.id, {
      version: stored.version,
      action: 'edit',
      content: doc,
    });
    r.doc = updated.id;
    r.text += '\n已保存到需求工坊 ' + r.doc + '，当前为讨论稿，没有派发任务。';
    await c.file('requirement.md', '需求草稿', exportSpec(updated));
  }
  r.draft = [
    '请核对以下需求和验收条件，先标出歧义与遗漏。',
    doc.title,
    ...doc.slices.map((s) => '- ' + s.goal + '\n  验收 · ' + s.acceptance),
  ].join('\n');
  if (missing || doc.questions) r.status = 'attention';
}
export async function summary(c: JobContext) {
  const f = c.fields,
    r = c.report,
    days = num(f.days, 1, 180, 7),
    now = Date.now(),
    since = now - days * 86400000;
  const inWindow = (n: number) => n >= since && n <= now;
  const repo = (await git(c.dir, ['rev-parse', '--show-toplevel'], c.signal)).trim();
  let gitText = '',
    gitNote = '';
  if (repo) {
    try {
      gitText = await gitChecked(
        c.dir,
        [
          'log',
          '--since=' + new Date(since).toISOString(),
          '--until=' + new Date(now).toISOString(),
          '--max-count=141',
          '--no-merges',
          '--format=%h%x09%cs%x09%s',
          '--',
          '.',
        ],
        c.signal,
      );
    } catch {
      c.signal.throwIfAborted();
      gitNote = '当前 Git 历史暂不可读，请检查仓库是否已有提交。';
    }
  } else gitNote = '当前范围没有可读取的 Git 仓库，仅汇总寻迹和已提供的外部记录。';
  const all = gitText.trim().split(/\r?\n/).filter(Boolean);
  const records = all.slice(0, 140).map((row) => {
    const [sha, date, ...rest] = row.split('\t');
    return { sha, date: date || '', title: line(rest.join(' ')).slice(0, 180) };
  });
  const tasks = c.team.dashboard().work;
  const closed = c.book
    .list()
    .filter((e) => e.state === 'resolved')
    .filter((e) => {
      const detail = c.book.detail(e.id);
      const final =
        detail.check?.confirmation?.at ??
        Math.max(0, ...detail.log.filter((v) => v.type === 'change' || v.type === 'check').map((v) => v.at));
      return inWindow(final || e.last);
    });
  const done = tasks.filter((t) => t.state === 'accepted' && inWindow(t.updated));
  const groups: Record<string, string[]> = { 新功能: [], 修复: [], 性能: [], 维护与文档: [] };
  for (const row of records) {
    const tag = /^perf(?:\b|[(!:])|性能|提速|加速|降低延迟/i.test(row.title)
      ? '性能'
      : /^(?:fix|revert|hotfix)\b|修正|修复|解决/i.test(row.title)
        ? '修复'
        : /^(?:feat|add)\b|增加|新增|支持/i.test(row.title)
          ? '新功能'
          : '维护与文档';
    groups[tag]!.push('- ' + mdText(row.title) + ' (' + row.sha + ' · ' + row.date + ')');
  }
  const result = [
    '# ' +
      mdText(String(f.title || c.book.project.title)).slice(0, 100) +
      ' · ' +
      (f.release === true ? '版本变更' : '开发周报'),
    new Date(since).toLocaleDateString('zh-CN') + ' — ' + new Date(now).toLocaleDateString('zh-CN'),
  ];
  for (const [k, items] of Object.entries(groups))
    if (items.length) result.push('## ' + k + '\n' + items.join('\n'));
  if (done.length) result.push('## 已验收\n' + done.map((t) => '- ' + t.id + ' ' + mdText(t.title)).join('\n'));
  if (closed.length)
    result.push('## 本期已解决的问题\n' + closed.map((t) => '- ' + t.id + ' ' + mdText(t.title)).join('\n'));
  if (f.release !== true) {
    const pending = tasks.filter((t) => !['accepted', 'stopped'].includes(t.state)).slice(0, 16);
    if (pending.length)
      result.push(
        '## 进行中与阻塞项\n' +
          pending
            .map(
              (t) =>
                '- ' +
                t.id +
                ' · ' +
                workNames[t.state] +
                ' · ' +
                mdText(t.title) +
                (t.waiting ? ' · ' + mdText(t.waiting) : ''),
            )
            .join('\n'),
      );
  }
  const external = String(f.value || '').trim();
  if (external) {
    const structured = /^\s*[\[{]/.test(external);
    const rows = structured
      ? parseCommunity(external)
          .filter((v) => v.state === 'closed' || v.state === 'merged')
          .map((v) => '- #' + v.number + ' ' + mdText(v.title))
      : external
          .split('\n')
          .filter((s) => s.trim())
          .map((l) => '- ' + mdText(l))
          .slice(0, 40);
    if (rows.length) result.push('## 已提供的外部记录\n' + rows.join('\n'));
  }
  if (result.length === 2) result.push('当前范围内没有可归入报告的提交、任务或反馈。');
  if (gitNote || all.length > 140) {
    r.status = 'attention';
    result.push('> ' + (gitNote || '提交超过 140 条，仅列出最近 140 条。'));
  }
  r.text = result.join('\n\n');
  r.draft = r.text;
  r.metrics = [
    { label: '提交', value: String(records.length) },
    { label: '已验收', value: String(done.length) },
    { label: '已解决', value: String(closed.length) },
  ];
  await c.file(f.release ? 'CHANGELOG-draft.md' : 'weekly-report.md', 'Markdown 草稿', r.text);
}
const cleanGraph = (s: string) => s.replace(/["`<>{}\[\]\n;|&]/g, ' ').slice(0, 72);
export async function diagram(c: JobContext) {
  const r = c.report;
  await c.book.index.refresh();
  const g = blueprint(c.book),
    focus = String(c.fields.focus || '')
      .toLowerCase()
      .trim();
  const active = new Set((c.turn?.files || []).map((f) => f.path));
  const seeds = g.points
    .filter((p) =>
      focus
        ? [p.label, p.file, ...p.symbols].join(' ').toLowerCase().includes(focus)
        : active.size
          ? active.has(p.file || '')
          : p.changed,
    )
    .map((p) => p.id)
    .slice(0, 8);
  if (focus) validate(seeds.length, '未找到匹配的文件、路由或函数，请缩短关键词。');
  if (!seeds.length)
    seeds.push(
      ...g.points
        .filter((p) => p.layer === 'api')
        .slice(0, 6)
        .map((p) => p.id),
    );
  if (!seeds.length) seeds.push(...g.points.slice(0, 8).map((p) => p.id));
  validate(seeds.length, '当前项目没有可用的源码节点，请先接入项目或建立索引。');
  const area = projectArea(g, seeds, 2, 28);
  const ids = new Map(area.points.map((p, i) => [p.id, 'N' + i]));
  const nodes = (r.nodes = area.points.map((p) => ({ id: ids.get(p.id)!, label: cleanGraph(p.label) })));
  const edges = (r.edges = area.links
    .filter((l) => ids.has(l.from) && ids.has(l.to))
    .slice(0, 50)
    .map((l) => ({ a: ids.get(l.from)!, b: ids.get(l.to)!, label: cleanGraph(l.label || l.kind) })));
  const flow = [
    'flowchart LR',
    ...nodes.map((p) => '  ' + p.id + '["' + p.label + '"]'),
    ...edges.map((e) => '  ' + e.a + ' -->|"' + e.label + '"| ' + e.b),
  ].join('\n');
  const sequence = [
    'sequenceDiagram',
    ...nodes.map((p) => '  participant ' + p.id + ' as ' + p.label),
    ...edges.map((e) => '  ' + e.a + '->>' + e.b + ': ' + e.label.replaceAll(':', ' ')),
  ].join('\n');
  const plant = [
    '@startuml',
    ...nodes.map((p) => 'participant "' + p.label + '" as ' + p.id),
    ...edges.map((e) => e.a + ' -> ' + e.b + ' : ' + e.label),
    '@enduml',
  ].join('\n');
  const code = c.fields.format === 'sequence' ? sequence : c.fields.format === 'plant' ? plant : flow;
  r.metrics = [
    { label: '节点', value: String(nodes.length) },
    { label: '关系', value: String(edges.length) },
  ];
  r.text =
    '静态索引中的关联路径，时序为推演顺序，未观测真实调用时间。' +
    (g.partial ? '索引存在截断。' : '') +
    '\n\n' +
    code;
  r.draft = '请核对这份静态关系图中可能遗漏或不准确的调用关系。\n' + code;
  await c.file('architecture.mmd', 'Mermaid 架构图', flow);
  await c.file('sequence.mmd', 'Mermaid 时序草图', sequence);
  await c.file('sequence.puml', 'PlantUML 时序草图', plant);
  await c.file(
    'architecture.md',
    '可插入 README 的片段',
    '## 项目关系图\n\n```mermaid\n' + flow + '\n```\n\n根据静态索引生成，时序信息需用运行记录确认。',
  );
}
export async function prompt(c: JobContext) {
  const f = c.fields,
    r = c.report;
  const goal = String(f.goal || '').trim();
  validate(goal, '请填写目标。');
  const selected = String(f.files || '')
    .split(/\n|,|，/)
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 12);
  const packet = await c.team.preview({
    goal,
    acceptance: f.acceptance || '',
    constraints: f.constraints || '',
    strategy: f.mode === 'review' ? 'ask' : f.mode === 'team' ? 'team' : 'fix',
    autoFind: true,
    snippets: false,
    files: selected,
  });
  const refs = unique([...selected, ...packet.paths.filter((p) => p.selected).map((p) => p.file)]).slice(0, 10);
  const base = [
    f.mode === 'review'
      ? '请只做独立审查，按严重性列出依据与建议，不改文件。'
      : f.mode === 'plan'
        ? '请先给出两种可行方案、取舍和风险，暂不改动。'
        : '请按以下目标实施并验证，保留现有工作。',
    '## 目标\n' + safeText(goal, 1800),
    f.constraints ? '## 边界\n' + safeText(f.constraints, 1000) : '',
    refs.length ? '## 相关位置\n' + refs.map((f) => '- ' + safeText(f, 300)).join('\n') : '',
    packet.rules.length
      ? '## 适用约定\n' +
        packet.rules
          .slice(0, 6)
          .map((rule) => '- ' + safeText(rule.body, 310))
          .join('\n')
      : '',
    '## 验收\n' +
      (f.acceptance
        ? safeText(f.acceptance, 1200)
        : '说明可观察的结果，列出实际执行过的检查与仍未验证的内容。'),
  ];
  r.text = r.draft = base.filter(Boolean).join('\n\n');
}
export async function handoff(c: JobContext) {
  const f = c.fields,
    r = c.report,
    b = await briefing(c.service, c.project, true);
  const items = c.service.engine
    .history(c.project)
    .filter(
      (v) => ['verify', 'review', 'journey', 'memory', 'compare'].includes(v.tool) && v.status !== 'running',
    )
    .slice(0, 6);
  let discussion = '';
  if (f.history === true && f.session && c.service.link) {
    const where = await c.service.link.target(String(f.session));
    validate(where.id === c.project, '来源会话与项目不符。');
    const msgs = await c.service.link.native.read(c.root, String(f.session));
    discussion = msgs.turns
      .slice(-6)
      .map((v) => (v.who === 'user' ? '用户' : '助手') + ' · ' + safeText(v.body, 380))
      .join('\n');
  }
  const decisions = c.service.engine.decisions(c.project);
  r.text = [
    '# 继续开发 · ' + safeText(c.book.project.title, 100),
    f.goal ? '下一步  ' + safeText(f.goal, 500) : '',
    b.text.slice(0, 3100),
    decisions.length
      ? '## 已确认决定\n' +
        decisions
          .slice(0, 6)
          .map((d) => '- ' + d.title + ' · ' + d.body.slice(0, 240))
          .join('\n')
      : '',
    items.length
      ? '## 最近检查与记录\n' +
        items
          .map(
            (v) =>
              '- ' +
              v.title +
              ' · ' +
              new Date(v.started).toLocaleString('zh-CN') +
              ' · ' +
              v.status +
              ' ' +
              (v.metrics || []).map((m) => m.label + ' ' + m.value).join(' / '),
          )
          .join('\n')
      : '',
    discussion ? '## 来源会话的公开摘录，仅供参考\n' + discussion : '',
    '在修改前重新核对当前分支、未提交内容与验收条件。',
  ]
    .filter(Boolean)
    .join('\n\n')
    .slice(0, 6800);
  r.draft = r.text;
  await c.file('handoff.md', '会话交接单', r.text);
}
export function classify(name: string, text = '') {
  const hint = name + ' ' + text.slice(0, 1900);
  if (/发票|税额|开票|invoice/i.test(hint)) return '发票';
  if (/对账单|账单|账期|流水|statement|receipt|收据/i.test(hint)) return '账单';
  if (/合同|甲方|乙方|协议|contract|agreement/i.test(hint)) return '合同';
  if (/技术|规范|文档|需求|设计|论文|报告|手册|指南|whitepaper|specification|manual|prd|readme/i.test(hint))
    return '技术资料';
  return '待分类';
}
function archiveName(name: string, day: string, category: string, used: Set<string>) {
  const ext = path.extname(name).toLowerCase(),
    base =
      path
        .basename(name, path.extname(name))
        .normalize('NFKC')
        .replace(/[^\p{Letter}\p{Number}_. -]+/gu, '_')
        .replace(/(^[. ]+)|([. ]+$)/g, '')
        .slice(0, 90) || '未命名';
  let suffix = 0,
    target = '';
  do {
    target = category + '/' + day + '-' + base + (suffix ? ' (' + (suffix + 1) + ')' : '') + ext;
    suffix++;
  } while (used.has(target.toLowerCase()));
  used.add(target.toLowerCase());
  return target;
}
async function pdfFirstPage(assets: string, bytes: Buffer) {
  const mod = path.join(assets, 'vendor', 'unpdf', 'dist', 'index.mjs');
  const isBundled = await fs
    .stat(mod)
    .then((s) => s.isFile())
    .catch(() => false);
  const unpdf: typeof import('unpdf') = isBundled
    ? await import(pathToFileURL(mod).href)
    : await import('unpdf');
  const doc = await unpdf.getDocumentProxy(new Uint8Array(bytes), {
    useSystemFonts: false,
    disableFontFace: true,
    verbosity: 0,
  });
  try {
    return (await unpdf.extractText(doc, { mergePages: true, pages: [1] })).text.slice(0, 2200);
  } finally {
    await doc.loadingTask.destroy().catch(() => {});
  }
}
export async function archive(c: JobContext) {
  const f = c.fields,
    r = c.report;
  const folder =
    f.location === 'downloads'
      ? path.join(os.homedir(), 'Downloads')
      : await localPath(c.dir, String(f.path || '.'), 'dir');
  const base = await fs.realpath(folder).catch(() => undefined);
  validate(base && path.relative(base, folder) === '', '资料目录不存在或已被重定向，请检查目录。');
  const entries = (await fs.readdir(base, { withFileTypes: true }))
    .filter(
      (e) =>
        e.isFile() &&
        !e.isSymbolicLink() &&
        !e.name.startsWith('.') &&
        !restrictPath(e.name) &&
        /\.(?:pdf|txt|md|docx|xlsx|csv|rtf)$/i.test(e.name),
    )
    .sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
  const rows: string[][] = [];
  let extracted = 0,
    copied = 0,
    skipped = 0,
    failed = 0,
    total = 0;
  const preview: { name: string; target: string; identity: string; contentHash: string }[] = [],
    used = new Set<string>();
  const identity = (st: Awaited<ReturnType<typeof fs.stat>>) =>
    [st.dev, st.ino, st.ctimeMs, st.mtimeMs, st.size].join('|');
  for (const e of entries.slice(0, 100)) {
    c.signal.throwIfAborted();
    const src = await localPath(base, e.name, 'file', 25000000).catch(() => '');
    if (!src) {
      skipped++;
      continue;
    }
    const st = await fs.lstat(src);
    if (!st.isFile() || st.nlink !== 1) {
      skipped++;
      continue;
    }
    let body = '',
      source = '文件名',
      contentHash = '';
    if (f.content === true && st.size <= 10000000 && /\.(?:txt|md|pdf)$/i.test(e.name)) {
      try {
        const bytes = await fs.readFile(src, { signal: c.signal });
        contentHash = hash(bytes);
        if (/\.pdf$/i.test(e.name)) {
          body = await pdfFirstPage(c.service.assets, bytes);
          source = body.trim() ? 'PDF 首页' : '未识别正文';
        } else {
          body = bytes.subarray(0, 10000).toString('utf8').slice(0, 2200);
          source = '正文摘要';
        }
        if (body.trim()) extracted++;
      } catch {
        c.signal.throwIfAborted();
        source = '仅文件名，正文读取失败';
        failed++;
      }
    }
    const category = classify(e.name, body);
    const stamp = new Date(st.mtimeMs - st.mtime.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    const target = archiveName(e.name, stamp, category, used);
    preview.push({ name: e.name, target, identity: identity(st), contentHash });
    total += st.size;
    rows.push([safeText(e.name, 130), category, safeText(target, 150), source]);
  }
  const signature = hash(JSON.stringify({ base, contents: f.content === true, preview }));
  r.version = signature;
  if (f.copy === true) {
    validate(preview.length > 0 && f.signature === signature, '目录内容或归档条件有变化，请重新预览后再复制。');
    validate(total <= 512 * 1024 * 1024, '本次副本超过 512 MB，请选择范围更小的目录。');
    const dest = path.join(c.directory, '分类副本');
    await fs.mkdir(dest, { recursive: false, mode: 0o700 });
    const created = new Set<string>();
    for (const item of preview) {
      c.signal.throwIfAborted();
      const target = path.join(dest, item.target);
      validate(underneath(dest, target), '目标路径不正确。');
      const sub = path.dirname(target);
      if (!created.has(sub)) {
        await fs.mkdir(sub, { recursive: false, mode: 0o700 });
        created.add(sub);
      }
      const source = await localPath(base, item.name, 'file', 25000000);
      const handle = await fs.open(source, 'r');
      try {
        const st = await handle.stat();
        validate(st.isFile() && st.nlink === 1 && identity(st) === item.identity, '原件已改变，请重新预览。');
        const bytes = await handle.readFile({ signal: c.signal });
        validate(
          identity(await handle.stat()) === item.identity &&
            (!item.contentHash || item.contentHash === hash(bytes)),
          '原件已改变，请重新预览。',
        );
        validate((await fs.realpath(sub)) === sub, '分类目录已改变，未继续复制。');
        await fs.writeFile(target, bytes, { flag: 'wx', mode: 0o600 });
        copied++;
      } finally {
        await handle.close();
      }
    }
  }
  r.metrics = [
    { label: '资料', value: String(rows.length) },
    { label: '提取正文', value: String(extracted) },
    { label: '已复制', value: String(copied) },
  ];
  r.table = { headers: ['原文件', '分类', '建议文件名', '依据'], rows };
  const warnings = [
    entries.length > 100 ? '仅检查前 100 份资料。' : '',
    skipped ? '跳过 ' + skipped + ' 个超过 25 MB、不可访问或多重链接文件。' : '',
    failed ? '有 ' + failed + ' 个文件未提取到正文，已按文件名分类。' : '',
  ].filter(Boolean);
  if (warnings.length) r.status = 'attention';
  r.text = [
    rows.length
      ? copied
        ? '分类副本已保存在 ' + path.join(c.directory, '分类副本') + '。原件保持不变。'
        : '预览完成，预计占用 ' +
          (total / 1048576).toFixed(2) +
          ' MB。文件名前缀采用本机修改日期，确认后只创建分类副本。'
      : '没有找到符合条件的文件。',
    ...warnings,
  ].join('\n');
  await c.file('archive-plan.json', '分类清单', JSON.stringify(rows, null, 2));
}
export async function scaffold(c: JobContext) {
  const name = String(c.fields.name || '').trim();
  validate(
    /^[A-Za-z][A-Za-z0-9]{0,40}$/.test(name) && !/^(?:con|prn|nul|aux|com\d|lpt\d)$/i.test(name),
    '模块名请使用可保存的英文或数字，并以字母开头。',
  );
  const type = name[0]!.toUpperCase() + name.slice(1),
    key = name[0]!.toLowerCase() + name.slice(1);
  const fields = String(c.fields.columns || 'title:string,active:boolean')
    .split(/[,，\n]/)
    .filter((s) => s.trim())
    .map((s) =>
      s
        .trim()
        .split(':')
        .map((t) => t.trim()),
    );
  validate(
    fields.length > 0 &&
      fields.length <= 32 &&
      fields.every(
        ([k, v, ...other]) =>
          !other.length &&
          !!k &&
          /^[a-zA-Z_]\w*$/.test(k) &&
          !['id', '__proto__', 'constructor', 'prototype'].includes(k) &&
          ['number', 'string', 'boolean', 'string[]'].includes(v || ''),
      ) &&
      new Set(fields.map((a) => a[0])).size === fields.length,
    '请使用不重复的 字段名:类型，例如 title:string,active:boolean。',
  );
  const custom = String(c.fields.template || '');
  validate(
    custom.length <= 32000 && !likelySecret(custom),
    '请移除模板中的凭据，并将内容限制在 32000 字符以内。',
  );
  const model =
    'export interface ' +
    type +
    ' {\n  id: string;\n' +
    fields.map(([k, v]) => '  ' + k + ': ' + v + ';').join('\n') +
    '\n}\n';
  const store = [
    model,
    'export function create' + type + 'Store() {',
    '  const items = new Map<string, ' + type + '>();',
    '  return {',
    '    list: () => [...items.values()],',
    '    read: (id: string) => items.get(id),',
    '    create(item: ' + type + ') {',
    '      if (items.has(item.id)) throw new Error("Duplicate id");',
    '      items.set(item.id, item); return item;',
    '    },',
    '    update(id: string, patch: Partial<Omit<' + type + ', "id">>) {',
    '      const current = items.get(id); if (!current) throw new Error("Not found");',
    '      const item = { ...current, ...patch, id }; items.set(id, item); return item;',
    '    },',
    '    remove: (id: string) => items.delete(id),',
    '  };',
    '}',
  ].join('\n');
  const product = custom
    ? custom.replaceAll('{{Name}}', type).replaceAll('{{name}}', key).replaceAll('{{model}}', model)
    : store;
  c.report.text = product;
  c.report.draft =
    '请根据以下模板和现有目录约定创建 ' + name + ' 模块。先检查同名文件，补充异常与边界测试。\n' + product;
  await c.file(key + '.ts', 'TypeScript 模块', product);
}
const keyName = (s: string) => (/^[A-Za-z_$][\w$]*$/.test(s) ? s : JSON.stringify(s));
const typeName = (s: string) => 'Api_' + s.replace(/[^A-Za-z0-9_$]/g, '_').slice(0, 90);
const asList = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
function schemaTypes(raw: Record<string, unknown>) {
  const names = new Map<string, string>(),
    warnings = new Set<string>(),
    seen = new Set<string>();
  const entries = Object.entries(raw);
  validate(entries.length <= 200, '模型超过 200 个，请选取一组关联接口。');
  for (const [name] of entries) {
    const base = typeName(name);
    let next = base,
      i = 1;
    while (seen.has(next)) next = base + '_' + ++i;
    seen.add(next);
    names.set(name, next);
  }
  let nodes = 0;
  const get = (value: unknown, depth = 0): string => {
    validate(++nodes <= 12000, '契约嵌套或展开规模超出限制，请按模块导入。');
    if (depth > 9) {
      warnings.add('超深嵌套使用 unknown');
      return 'unknown';
    }
    const s = object(value);
    const nested = (v: unknown) => get(v, depth + 1);
    const nullable = (v: string) => v + (s.nullable === true ? ' | null' : '');
    if (typeof s.$ref === 'string') {
      const found = /^#\/(?:components\/schemas|definitions)\/([^/]+)$/.exec(s.$ref);
      const key = found?.[1]?.replaceAll('~1', '/').replaceAll('~0', '~');
      const ref = key && names.get(key);
      if (!ref) warnings.add('未解析或外部引用使用 unknown');
      return nullable(ref || 'unknown');
    }
    if (Array.isArray(s.enum)) {
      const members = s.enum.filter((v) => v === null || ['number', 'boolean', 'string'].includes(typeof v));
      if (members.length > 150 || members.length !== s.enum.length) {
        warnings.add('大型或复合枚举使用 unknown');
        return 'unknown';
      }
      return nullable(members.map((v) => JSON.stringify(v)).join(' | ') || 'unknown');
    }
    for (const kind of ['allOf', 'oneOf', 'anyOf']) {
      const branches = asList(s[kind]);
      if (branches.length)
        return nullable(branches.map((v) => '(' + nested(v) + ')').join(kind === 'allOf' ? ' & ' : ' | '));
    }
    if (Array.isArray(s.type))
      return nullable(s.type.map((type) => nested({ ...s, type, nullable: false })).join(' | ') || 'unknown');
    if (s.type === 'array') return nullable('Array<' + nested(s.items) + '>');
    if (s.type === 'boolean' || s.type === 'string' || s.type === 'null') return nullable(s.type);
    if (s.type === 'integer' || s.type === 'number') return nullable('number');
    if (s.properties) {
      const req = asList(s.required),
        props = Object.entries(object(s.properties));
      validate(props.length <= 350, '单个模型超过 350 个字段，请缩小契约范围。');
      return nullable(
        '{ ' +
          props.map(([k, v]) => keyName(k) + (req.includes(k) ? '' : '?') + ': ' + nested(v)).join('; ') +
          ' }',
      );
    }
    if (s.type === 'object' || s.additionalProperties)
      return nullable('Record<string, ' + nested(s.additionalProperties) + '>');
    return 'unknown';
  };
  return {
    warnings,
    get,
    definitions: entries.map(([k, v]) => 'export type ' + names.get(k) + ' = ' + get(v) + ';'),
  };
}
function bodySchema(value: unknown) {
  const s = object(value),
    content = object(s.content);
  return (
    object(content['application/json'] ?? Object.entries(content).find(([type]) => type.endsWith('+json'))?.[1])
      .schema ?? s.schema
  );
}
export async function contract(c: JobContext) {
  const source = c.fields.path
    ? await readLocal(c.dir, String(c.fields.path), 1300000)
    : String(c.fields.value || '');
  let spec: Record<string, unknown>;
  try {
    spec = object(parseYaml(source, { maxAliasCount: 16 }));
  } catch {
    throw new InputError('请提供可解析的 OpenAPI JSON 或 YAML。');
  }
  validate((spec.openapi || spec.swagger) && spec.paths, '缺少 OpenAPI 文档声明或 paths。');
  const schema = schemaTypes(object(object(spec.components).schemas || spec.definitions));
  const lines = [
    '// Generated from local OpenAPI definitions. Review authentication and the public data shape before use.',
    ...schema.definitions,
  ];
  const available = c.book.index.endpoints.filter((v) => v.side === 'server');
  const rows: string[][] = [];
  const normalize = (s: string) => s.replace(/:[\w-]+|\{[^}]+\}/g, ':id').replace(/\/$/, '');
  const paths = Object.entries(object(spec.paths));
  validate(paths.length <= 200, '路径超过 200 条，请按模块导入。');
  for (const [route, group] of paths) {
    if (
      !route.startsWith('/') ||
      route.startsWith('//') ||
      /[?#\\\x00-\x1f]/.test(route) ||
      route.split('/').includes('..')
    ) {
      schema.warnings.add('已跳过无效路径');
      continue;
    }
    for (const [method, info] of Object.entries(object(group))) {
      if (!/^(get|put|post|delete|patch|head)$/i.test(method)) continue;
      const op = object(info),
        responses = object(op.responses),
        key =
          Object.keys(responses)
            .filter((k) => /^2\d\d$/.test(k))
            .sort()[0] || 'default';
      const res = object(responses[key]),
        parameters = [...asList(object(group).parameters), ...asList(op.parameters)].map(object);
      const body = bodySchema(op.requestBody) ?? parameters.find((s) => s.in === 'body')?.schema;
      const output = bodySchema(res);
      const query = unique(
        parameters.filter((s) => s.in === 'query' && typeof s.name === 'string').map((s) => String(s.name)),
      );
      const required = unique(
        parameters
          .filter((s) => s.in === 'query' && s.required === true && typeof s.name === 'string')
          .map((s) => String(s.name)),
      );
      const name = 'op' + (rows.length + 1) + '_' + typeName(String(op.operationId || method + '_' + route));
      const empty = /^head$/i.test(method) || key === '204' || key === '205';
      const inputBody = !/^(get|head)$/i.test(method) && body !== undefined;
      const bodyRequired =
        object(op.requestBody).required === true ||
        parameters.some((p) => p.in === 'body' && p.required === true);
      const responseType = empty
        ? 'void'
        : schema.get(output) + (['204', '205'].some((n) => Object.hasOwn(responses, n)) ? ' | undefined' : '');
      lines.push(
        '',
        'export async function ' +
          name +
          '(base: string, params: Record<string, string>' +
          (inputBody ? ', payload' + (bodyRequired ? '' : '?') + ': ' + schema.get(body) : '') +
          '): Promise<' +
          responseType +
          '> {',
        '  const route = ' + JSON.stringify(route) + '.replace(/\\{([^}]+)\\}/g, (_, key: string) => {',
        '    const value = params[key];',
        '    if (!Object.prototype.hasOwnProperty.call(params, key) || !value || value === "." || value === "..") throw new Error("Missing or invalid path parameter " + key);',
        '    return encodeURIComponent(value);',
        '  });',
        '  const url = new URL(base.replace(/\\/$/, "") + route);',
      );
      if (query.length)
        lines.push(
          '  const required: string[] = ' + JSON.stringify(required) + ';',
          '  for (const key of ' + JSON.stringify(query) + ') {',
          '    const value = params[key];',
          '    if (Object.prototype.hasOwnProperty.call(params, key) && value !== undefined) url.searchParams.set(key, value);',
          '    else if (required.includes(key)) throw new Error("Missing query parameter " + key);',
          '  }',
        );
      lines.push(
        '  const response = await fetch(url, { method: ' +
          JSON.stringify(method.toUpperCase()) +
          (inputBody
            ? ', ...(payload === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) })'
            : '') +
          ' });',
        '  if (!response.ok) throw new Error("HTTP " + response.status);',
      );
      if (!empty) {
        if (responseType.endsWith(' | undefined'))
          lines.push('  if (response.status === 204 || response.status === 205) return undefined;');
        lines.push('  return response.json();');
      }
      lines.push('}');
      const match = available.find(
        (e) =>
          (e.method === method.toUpperCase() || e.method === 'ALL') && normalize(e.route) === normalize(route),
      );
      rows.push([
        method.toUpperCase(),
        safeText(route, 350),
        match ? match.file + ':' + match.line : '静态索引未匹配',
      ]);
    }
  }
  validate(rows.length, '当前文档没有可生成的 HTTP 操作。');
  const code = lines.join('\n') + '\n';
  validate(code.length <= 2000000, '生成内容较多，请分模块处理。');
  const missing = rows.filter((row) => row[2] === '静态索引未匹配').length;
  if (missing || schema.warnings.size) c.report.status = 'attention';
  c.report.table = { headers: ['方法', '路径', '项目路由'], rows: rows.slice(0, 100) };
  c.report.metrics = [
    { label: '模型', value: String(schema.definitions.length) },
    { label: '请求函数', value: String(rows.length) },
    { label: '待核对路由', value: String(missing) },
  ];
  c.report.text = [
    '已生成 ' +
      schema.definitions.length +
      ' 个类型与 ' +
      rows.length +
      ' 个请求函数。首选 JSON 响应及字符串形式的路径和查询参数。认证、复合序列化与非 JSON 的处理需按项目补充。',
    ...schema.warnings,
    missing ? '静态索引中未匹配的条目需要人工核实，不代表接口不存在。' : '',
    rows.length > 100 ? '预览前 100 条，下载文件包含所有生成的函数。' : '',
  ]
    .filter(Boolean)
    .join('\n');
  await c.file('api-client.ts', 'TypeScript 类型和请求函数', code);
}
