import { createHash } from 'node:crypto';
import type { Finding, Level, Location, Observation, Rule } from '../shared/model';
import { pathname } from '../shared/privacy';

export function routeShape(path: string) {
  return path.replace(/\/(?:\d+|[0-9a-f]{8}-[0-9a-f-]{27}|[0-9a-f]{24})(?=\/|$)/gi, '/:id');
}
function origin(url?: string) {
  try {
    return new URL(url!).origin;
  } catch {
    return '';
  }
}
export function signature(event: Observation) {
  const { kind, method, status, page, frames, message, url, element } = event;
  const top = frames[0];
  const frame = top && [top.file, top.line, top.fn];
  const parts =
    kind === 'request' || kind === 'slow'
      ? [origin(url), method, routeShape(pathname(url)), status]
      : kind === 'resource'
        ? [url, page]
        : [origin(page), frame || page, message.replace(/\s+/g, ' '), element];
  return createHash('sha256')
    .update(JSON.stringify([kind, ...parts]))
    .digest('hex')
    .slice(0, 24);
}
export function displayTitle(e: Observation) {
  if (e.method) return e.method + ' ' + (pathname(e.url) || '/');
  if (e.kind === 'resource') return '加载失败 · ' + (pathname(e.url).split('/').at(-1) || e.message);
  return (
    e.message
      .replace(/^(?:Uncaught(?: \(in promise\))?\s+)?(?:TypeError|Error|ReferenceError|SyntaxError):\s*/i, '')
      .split('\n')[0]!
      .slice(0, 200) || e.message
  );
}
// A bounded glob matcher keeps user-defined rules declarative and avoids regex backtracking.
export function glob(pattern: string, text: string) {
  let p = 0,
    t = 0,
    wildcard = -1,
    checkpoint = 0;
  while (t < text.length) {
    if (pattern[p] === '*') {
      wildcard = p++;
      checkpoint = t;
    } else if (pattern[p] === text[t]) {
      p++;
      t++;
    } else if (wildcard >= 0) {
      p = wildcard + 1;
      t = ++checkpoint;
    } else return false;
  }
  while (pattern[p] === '*') p++;
  return p === pattern.length;
}
export function matches(rule: Rule, e: Observation) {
  const m = rule.match;
  return (
    !rule.disabled &&
    (!m.kind || e.kind === m.kind) &&
    (m.status === undefined || m.status === e.status) &&
    (!m.path || glob(m.path, pathname(e.url || e.page))) &&
    (!m.contains || e.message.toLowerCase().includes(m.contains.toLowerCase()))
  );
}
export function priority(e: Observation, rule?: Rule): Level {
  if (rule?.level) return rule.level;
  if (
    e.kind === 'exception' ||
    e.kind === 'build' ||
    (e.kind === 'request' && (e.status === 0 || e.status! >= 500))
  )
    return 'P1';
  if (e.kind === 'resource' || e.kind === 'console') return 'P3';
  return 'P2';
}
export function diagnose(e: Observation, location: Location | undefined, rule?: Rule): Finding {
  const { kind, status, method, url, message } = e;
  const level = priority(e, rule);
  const answer = (headline: string, explanation: string, steps: string[], verify: string): Finding => ({
    headline,
    explanation: rule?.hint || explanation,
    steps,
    verify: rule?.verify || verify,
    level,
    rule,
  });
  const target = [method, pathname(url)].filter(Boolean).join(' ');
  const code = location ? location.file.split('/').pop() + ':' + location.line : undefined;
  const call = e.crumbs.findLast((c) => c.kind === 'click')?.label;
  const repeat = call ? '再次点击「' + call + '」' : '重做触发操作';
  const netVerify = repeat + '，确认 ' + target + ' 返回预期状态，随后核对页面结果和服务日志。';
  if (kind === 'build') {
    const verify = '使用原项目、相同配置和同一条构建命令重新检查。确认退出码为 0，且原诊断不再出现。';
    if (/\bTS2307\b|\bTS7016\b/.test(message))
      return answer(
        '模块或类型声明无法解析',
        '先检查导入路径、实际文件名大小写和导出入口，再确认构建时使用的 TypeScript 配置。',
        ['区分缺少运行依赖与缺少类型声明。', '对照路径别名、工作区依赖声明及模块解析模式。'],
        verify,
      );
    if (/\bTS(?:2322|2345|2769|2353)\b/.test(message))
      return answer(
        '传入值与目标类型不一致',
        '对照赋值或调用两端的类型。先检查报错中最内层的字段差异，再回到数据来源。',
        ['核对必填字段、联合类型分支和可能为空的值。', '在边界处校验或转换数据，保留类型检查。'],
        verify,
      );
    if (/\bTS(?:2339|2551|2532|18048)\b/.test(message))
      return answer(
        '类型或空值分支缺少处理',
        '查看目标对象类型和当前条件分支。检查字段是否真的存在、是否需要先缩小联合类型。',
        ['核实接口类型与实际返回值。', '为缺少字段或空值的场景添加明确处理。'],
        verify,
      );
    return answer(
      '编译器给出了出错位置',
      '从最早一条编译诊断开始核对源码。后续多条报错可能由同一处改动引发。',
      ['核对发生问题的构建命令和配置。', '先修改最小错误，再重新检查其他诊断是否仍然存在。'],
      verify,
    );
  }
  if (kind === 'slow')
    return answer(
      '等待时间偏长',
      '本次耗时 ' + (e.duration ?? '未知') + ' ms。耗时包含浏览器等待，尚不能判断是网络还是服务处理慢。',
      ['分开查看连接、等待首字节和数据传输的耗时。', '比较相同输入下的服务耗时，检查是否存在串行调用。'],
      repeat + '至少三次，对比耗时和业务结果，确认都满足项目的性能目标。',
    );
  if (kind === 'request') {
    const back =
      location?.role === 'literal'
        ? '错误文本与 ' + code + ' 中的常量一致。检查进入该分支的输入条件。'
        : location?.role === 'handler'
          ? '请求方法和路径与 ' + code + ' 的路由一致。先核对服务日志和下游返回。'
          : '先用请求时间' +
            (e.trace ? '和请求编号 ' + e.trace : '') +
            '核对网关及应用日志，确认失败发生在哪一层。';
    if (status === 0)
      return answer(
        '没有收到 HTTP 响应',
        '请求可能中断、超时或被浏览器拦截，需要结合网络面板判断。',
        ['确认目标服务正在运行，并核对域名与开发代理配置。', '检查浏览器网络面板中的请求状态和错误原因。'],
        netVerify,
      );
    if (status === 401 || status === 403)
      return answer(
        status === 401 ? '请求需要登录' : '当前操作被拒绝',
        '核对复现时的用户角色、登录状态和页面对拒绝访问的处理。',
        ['确认当前账号的预期权限。', '确认界面给出了相应的引导。'],
        repeat + '，分别用有权和无权的账号核对预期结果。',
      );
    if (status === 404 || status === 405)
      return answer(
        status === 404 ? '资源或路由未找到' : '请求方法不匹配',
        '对照实际部署的地址、代理前缀与路由注册，区分路径错误与业务数据不存在。',
        ['从调用位置检查请求拼接和环境配置。', '核对后端实际注册的方法和路径。'],
        netVerify,
      );
    if (status === 400 || status === 422)
      return answer(
        '请求数据未通过校验',
        back,
        ['对照响应提示检查必填字段、类型、空值和单位。', '验证发送前是否进行过转换，避免在多处重复转换。'],
        netVerify,
      );
    if (status === 429)
      return answer(
        '请求过于频繁',
        '检查同一操作是否重复发起请求，以及服务端建议的重试间隔。',
        ['查看调用时序，核对重复订阅与自动重试策略。'],
        netVerify,
      );
    return answer(
      status && status >= 500 ? '服务返回异常' : '请求结果不符合预期',
      back,
      ['核对调用端传入的数据类型、单位和必要字段。', '在失败分支补充最小复现用例，验证正常和边界输入。'],
      netVerify,
    );
  }
  if (kind === 'resource')
    return answer(
      '页面资源加载失败',
      '检查构建产物中的文件名、静态资源目录和部署前缀。',
      ['在网络面板确认失败的完整路径和响应类型。', '对照输出目录，核实资源是否随当前版本发布。'],
      '重新加载原页面，确认资源可访问且正常显示。',
    );
  if (kind === 'feedback')
    return answer(
      '核对页面与预期',
      e.element
        ? '复现时选中了 ' + e.element + '。先检查该元素对应的组件与交互状态。'
        : '请对照现场描述复现问题，确认页面状态和操作条件。',
      ['确认窗口尺寸、页面数据和操作顺序。', '修改后重做同一操作并检查相邻状态。'],
      e.expected || repeat + '，核对页面反馈与预期一致。',
    );
  const field = /(?:reading|property)\s+['"]([^'"]+)['"]/i.exec(message)?.[1];
  if (/undefined|null/i.test(message) && /read|property|properties|destructur/i.test(message)) {
    return answer(
      '访问了尚不存在的值',
      '读取' +
        (field ? '字段 ' + field : '属性') +
        ' 时对象为空。' +
        (code ? '先查看 ' + code + ' 上游的数据来源。' : '需要补充第一个业务栈帧来定位具体表达式。'),
      [
        '检查数据加载完成前、空结果和失败分支的对象状态。',
        '按业务预期补齐空态或推迟渲染，保留真实异常的可见性。',
      ],
      repeat + '，分别覆盖空数据、加载中和正常结果，确认界面正确且没有同类异常。',
    );
  }
  if (/is not a function/i.test(message))
    return answer(
      '调用对象不是函数',
      '检查该符号在运行时的类型、导出方式与实际依赖版本。',
      ['核对命名导入、默认导入和调用参数。', '检查数据覆盖或异步初始化前后的值。'],
      repeat + '，确认目标函数执行成功，原报错没有重现。',
    );
  return answer(
    kind === 'console' ? '应用主动记录了错误' : '运行期异常',
    code
      ? location?.role === 'candidate'
        ? '报错原文与 ' + code + ' 中的字符串一致，需复现确认是否执行了该分支。'
        : '第一条可匹配的应用堆栈指向 ' + code + '。检查进入该行前的输入和状态。'
      : '暂无唯一的源码位置。可补充包含文件名和行号的堆栈，或检查项目目录是否对应当前版本。',
    ['对照最后一次页面操作和报错时刻复现。', '从应用栈向上核对实际参数和异步结果。'],
    repeat + '，核对功能结果和控制台，确认同一异常没有再次出现。',
  );
}
