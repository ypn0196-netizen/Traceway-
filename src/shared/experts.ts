import { defaultFlow, validateFlow, flowWaves, type FlowStep } from './flow';
import type { Fields } from './engineering';

export const modes = {
  auto: '自动判断',
  development: '开发实现',
  writing: '写作交付',
  review: '专项审查',
  planning: '方案设计',
} as const;
export type Mode = keyof typeof modes;
export type Specialist = FlowStep & { writes?: boolean; final?: boolean };
export { workflows } from './flow';
export function classifyWork(goal: string, mode: unknown): Exclude<Mode, 'auto'> {
  if (mode === 'development' || mode === 'writing' || mode === 'planning' || mode === 'review') return mode;
  if (
    /只(?:做|需|要)?(?:检查|审查|审阅)|审查(?:一下)?(?:本次|代码|提交|改动)|code\s*review|review\s+(?:this|the|my)|^评审/i.test(
      goal,
    )
  )
    return 'review';
  if (
    /撰写|写一?(?:篇|封)|(?:写|编写|起草|整理|生成).{0,28}(?:文章|文档|文案|周报|报告|说明|邮件|教程|手册|指南|公告|发言稿|博客|汇报|新闻稿)|润色|改写文章|翻译|推文|公众号|宣传稿|新闻稿|发言稿|博客|演讲|写作|write (?:a |an )?(?:post|article|report|email)|blog post/i.test(
      goal,
    )
  )
    return 'writing';
  if (
    /先(?:看|分析|讨论|设计)|不(?:要)?改(?:动)?(?:代码|文件)|可行性|技术选型|出(?:一份)?方案|制定计划|如何实现|方案(?:设计|评估|对比)|设计思路|仅分析|不落地|plan only/i.test(
      goal,
    )
  )
    return 'planning';
  if (
    /开发|实现|代码|写个|编写|脚本|修复|重构|接口|组件|添加|改动|测试|功能|页面|bug|implement|refactor|fix/i.test(
      goal,
    )
  )
    return 'development';
  return 'planning';
}

export function expertPlan(f: Fields) {
  const goal = String(f.goal || '').trim();
  const acceptance = String(f.acceptance || '').trim();
  const mode = classifyWork(goal, f.mode);
  let flow = defaultFlow(mode, goal, acceptance);
  if (f.workflow !== undefined) {
    if (typeof f.workflow !== 'string') throw Error('工作流须为 JSON 文本。');
    let raw: unknown;
    try {
      raw = JSON.parse(f.workflow);
    } catch {
      throw Error('工作流 JSON 格式错误。');
    }
    flow = validateFlow(raw);
    if (flow.mode !== f.mode || flow.goal !== goal || flow.acceptance !== acceptance) {
      throw Error('工作流的模式、目标或验收条件与本次任务不一致，请重新预览。');
    }
  }
  const dependencies = new Set(flow.nodes.flatMap((node) => node.needs));
  const all: Specialist[] = flow.nodes.map((node) => ({
    ...node,
    writes: flow.mode === 'development' && node.template === 'developer',
    final: !dependencies.has(node.key),
  }));
  return { mode: flow.mode, goal, flow, all, waves: flowWaves(all) };
}
