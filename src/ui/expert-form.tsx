import { useState } from 'react';
import { ChevronRight, FileText, Users } from 'lucide-react';
import type { Fields, ProfileChoice, ProjectTarget } from '../shared/engineering';
import { expertPlan, modes } from '../shared/experts';
import './expert-form.css';
export function ExpertForm({
  fields: f,
  set,
  models,
  targets,
}: {
  fields: Fields;
  set: (v: Fields) => void;
  models: ProfileChoice[];
  targets?: ProjectTarget[];
}) {
  const { goal, mode, waves, all } = expertPlan(f);
  const [note, show] = useState('');
  const dir = targets?.find((t) => t.path === f.target);
  async function attach(file: File) {
    if (file.size > 30000) {
      show('请选取 30 KB 以内的文本资料，较长文档可填写项目内的相对路径。');
      return;
    }
    const text = await file.text();
    if (text.includes('\u0000')) {
      show('仅支持文本资料。');
      return;
    }
    set({ material: text.slice(0, 9000) });
    show(text.length > 9000 ? '资料只取前 9000 个字符，请核对。' : '');
  }
  return (
    <div className="expert-box">
      <div className="expert-modes" role="group" aria-label="选择协作方式">
        {Object.entries(modes).map(([key, label]) => (
          <button
            type="button"
            key={key}
            aria-pressed={(f.mode || 'auto') === key}
            onClick={() => set({ mode: key })}
          >
            {label}
          </button>
        ))}
      </div>
      <label className="en-field">
        <span>这次要交付什么</span>
        <textarea
          rows={3}
          maxLength={2400}
          aria-label="协作目标"
          value={String(f.goal || '')}
          onChange={(e) => set({ goal: e.target.value })}
          placeholder="例如，写一份面向用户的更新说明，或给搜索功能增加日期筛选并补测试。"
        />
      </label>
      <div className="expert-examples">
        {[
          ['写作示例', '写一份面向新用户的快速上手指南，包含操作步骤和常见问题。'],
          ['开发示例', '为订单列表实现按日期范围筛选，保留原有排序并增加边界测试。'],
          ['审查示例', '审查本次代码改动，重点检查权限、性能和失败状态。'],
        ].map(([title, text]) => (
          <button type="button" key={title} onClick={() => set({ goal: text!, mode: 'auto' })}>
            {title}
          </button>
        ))}
      </div>
      <div className="expert-plan">
        <b>
          <Users size={15} /> {modes[mode]} · {all.length} 个独立会话
        </b>
        <div className="expert-steps">
          {waves.map((wave, i) => (
            <div key={i}>
              {i > 0 && <ChevronRight size={15} />}
              <div>
                {wave.map((role) => (
                  <span title={role.goal} key={role.key}>
                    {role.name}
                  </span>
                ))}
              </div>
            </div>
          ))}
        </div>
        <small>
          {!goal ? '填写目标后自动判断分工。 ' : ''}
          {mode === 'development'
            ? '同组并行，只有实现工程师能写入独立副本。原目录不变。'
            : '同组并行，所有角色仅能读取和检索。'}{' '}
          预览不调用模型。
        </small>
      </div>
      <label className="en-field">
        <span>读者、约束和验收条件</span>
        <textarea
          rows={2}
          maxLength={1800}
          value={String(f.acceptance || '')}
          onChange={(e) => set({ acceptance: e.target.value })}
          placeholder="可选，例如面向非技术读者、不超过 800 字，或不能改变现有 API。"
        />
      </label>
      <div className="en-import">
        <label className="en-field">
          <span>补充材料</span>
          <textarea
            rows={3}
            maxLength={9000}
            aria-label="补充材料"
            value={String(f.material || '')}
            onChange={(e) => set({ material: e.target.value })}
            placeholder="粘贴需求、初稿或相关上下文。只带入这里填写的材料和项目约定。"
          />
        </label>
        <label className="expert-file">
          <FileText size={13} />
          选取文本
          <input
            type="file"
            accept=".txt,.md,.json,.csv,.log"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void attach(file);
              e.target.value = '';
            }}
          />
        </label>
        {note && <small>{note}</small>}
      </div>
      <label className="en-field">
        <span>重点文件</span>
        <textarea
          rows={2}
          value={String(f.paths || '')}
          onChange={(e) => set({ paths: e.target.value })}
          placeholder="可选，每行一个相对路径，例如 docs/需求.md 或 src/orders.ts"
        />
        <small>
          最多 6 个，根据 {dir?.name || '当前项目'} 定位。角色可按需检索任务目录，发送前请核对材料范围。
        </small>
      </label>
      <details className="en-checklist">
        <summary>调整各角色的模型</summary>
        {all.map((role) => (
          <label className="en-field" key={role.key}>
            <span>{role.role}</span>
            <select
              value={String(f['assign' + role.key] || '')}
              onChange={(e) => set({ ['assign' + role.key]: e.target.value })}
            >
              <option value="">按项目设置 · {role.tier === 'light' ? '轻量' : '复杂'}</option>
              <option value="default">使用宿主默认</option>
              {models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>
            <small>{role.goal}</small>
          </label>
        ))}
      </details>
    </div>
  );
}
