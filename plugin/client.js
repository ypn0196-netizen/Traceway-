// Loaded in DSH's conversation composer. All insertions use its own input facade.
window.__ModuleLoader__.load({
  id: 'dsh-plugin-traceway',
  factory(require) {
    const { createElement: h, useEffect, useState, useRef } = require('react');
    const buttonStyle = {
      display: 'inline-flex',
      alignItems: 'center',
      gap: 5,
      color: 'inherit',
      padding: '3px 7px',
      fontSize: 12,
      borderRadius: 6,
      border: 0,
      background: 'transparent',
      cursor: 'pointer',
      whiteSpace: 'nowrap',
      textDecoration: 'none',
    };
    const endpoint = (session) => '/traceway/companion?session=' + encodeURIComponent(session);
    const fallback = (session) => 'http://127.0.0.1:18765/#session=' + encodeURIComponent(session);
    const desktop = window.location.protocol === 'dsh-app:' && window.location.hostname === 'app';
    const panelId = 'traceway-workbench';
    let mountChat, nativeChat;
    /* TRACEWAY_CHAT_BUNDLE */
    // Keep tools and results in the originating conversation. No browser or
    // additional host opens and no action dispatches a chat message.
    const quickTools = [
      ['teamwork', '专家协作', '按目标分配合适角色', '多agent 写作 评审 开发 小队 并行'],
      ['prompt', '结构化提问', '目标、范围和验收', '提示词 描述 提问 引用 文件'],
      ['handoff', '会话交接', '打包进展与下一步', '续聊 进度 移交 记忆'],
      ['verify', '运行检查', '单测、类型与构建', '检查 test 测试 回归 lint 验证'],
      ['review', '提交前审查', '核对本轮或暂存差异', 'git diff review 检查 审核'],
      ['prd', '需求拆解', '生成任务清单', 'prd 看板 飞书 notion'],
      ['compare', '多方案对比', '独立实现和对比验证', '并行 方案 worktree 算法 基准'],
      ['journey', '页面走查', '关键路径与截图', '端到端 浏览器 自动化 e2e playwright'],
      ['logs', '日志回溯', '定位报错源文件', '异常 堆栈 错误'],
      ['doctor', '项目体检', '环境与依赖', '诊断 版本 node'],
      ['summary', '生成周报', '汇总近期交付', '发版 发布 changelog'],
      ['activity', '任务与用量', '进度、会话和用量', '看板 token 成本 进度'],
      ['memory', '项目决定', '保存与回顾已确认决定', '决策 记忆'],
      ['habits', '复盘与偏好', '从反馈整理项目约定', '规则 习惯 退回'],
      ['load', '接口与性能', '检查本机响应与延迟', '压测 采样 性能 api'],
      ['packages', '依赖与许可', '锁文件与安全公告', '漏洞 许可证 漏洞 cve npm'],
      ['diagram', '架构与时序图', '查看变更的上下游', '影响 依赖 mermaid plantuml'],
      ['contract', '接口契约', 'OpenAPI 与请求类型', 'swagger dto 接口'],
      ['scaffold', '代码模板', '生成类型及 CRUD 模块', '脚手架'],
      ['mock', '模拟数据', '生成关联样例数据', '造数 sql csv sqlite'],
      ['mask', '数据脱敏', '替换敏感字段', '隐私 csv json'],
      ['community', '社区巡检', '分类反馈与草拟回复', 'github gitee issue pr'],
      ['archive', '资料归档', '预览分类并保留原件', 'pdf 账单 发票 文件'],
      ['settings', '模型与保护', '模型分流与项目设置', '设置 安全 守卫 自动检查'],
    ];
    const recentKey = 'traceway:last-tools:v1';
    function recentTools() {
      try {
        const ids = JSON.parse(window.sessionStorage.getItem(recentKey) || '[]');
        return Array.isArray(ids)
          ? [...new Set(ids)].filter((id) => quickTools.some((v) => v[0] === id)).slice(0, 3)
          : [];
      } catch {
        return [];
      }
    }
    function rememberTool(id) {
      if (!quickTools.some((tool) => tool[0] === id)) return;
      try {
        window.sessionStorage.setItem(
          recentKey,
          JSON.stringify([id, ...recentTools().filter((v) => v !== id)].slice(0, 3)),
        );
      } catch {}
    }
    let currentTool;
    const turnSubscribers = new Map();
    function refreshTurns(session, seq) {
      nativeChat?.wake(session);
      const active = turnSubscribers.get(session);
      if (!active) return;
      if (seq) active.get(seq)?.refresh();
      else for (const entry of [...active.values()].slice(-2)) entry.refresh();
    }
    // Only visible change rows subscribe. Duplicate renders share one request;
    // running rows poll briefly with backoff and can always be refreshed manually.
    function subscribeToTurn(session, seq, notify) {
      if (!turnSubscribers.has(session)) turnSubscribers.set(session, new Map());
      const sessionMap = turnSubscribers.get(session);
      let entry = sessionMap.get(seq);
      if (!entry) {
        const listeners = new Set();
        let timer,
          ctrl,
          attempt = 0,
          closed = false;
        const read = async () => {
          if (closed || document.hidden) return;
          ctrl?.abort();
          const call = (ctrl = new AbortController());
          const timeout = setTimeout(() => call.abort(), 6000);
          try {
            const res = await fetch(endpoint(session) + '&turnSeq=' + seq, {
              cache: 'no-store',
              credentials: 'same-origin',
              signal: call.signal,
            });
            if (!res.ok || !res.headers.get('content-type')?.includes('application/json')) return;
            const value = await res.json();
            if (closed || ctrl !== call) return;
            const known =
              ['done', 'failed', 'attention', 'cancelled', 'running'].includes(value.status) &&
              /^[a-f0-9-]{36}$/i.test(value.reportId || '');
            entry.value = known
              ? {
                  status: value.status,
                  reportId: value.reportId,
                  label: String(value.label || '').slice(0, 64),
                }
              : null;
            for (const fn of listeners) fn(entry.value);
            if ((value.status === 'running' && attempt < 14) || (!known && attempt < 1)) {
              attempt++;
              timer = setTimeout(read, Math.min(14000, 1800 * attempt));
            }
          } catch {
            /* A failed optional status request never hides the actions. */
          } finally {
            clearTimeout(timeout);
          }
        };
        const refresh = () => {
          clearTimeout(timer);
          attempt = 0;
          void read();
        };
        const onVisibility = () => {
          if (!document.hidden) refresh();
        };
        document.addEventListener('visibilitychange', onVisibility);
        entry = {
          listeners,
          refresh,
          dispose() {
            closed = true;
            clearTimeout(timer);
            ctrl?.abort();
            document.removeEventListener('visibilitychange', onVisibility);
          },
        };
        sessionMap.set(seq, entry);
        refresh();
      }
      entry.listeners.add(notify);
      if (entry.value) notify(entry.value);
      return () => {
        entry.listeners.delete(notify);
        if (!entry.listeners.size) {
          entry.dispose();
          sessionMap.delete(seq);
          if (!sessionMap.size) turnSubscribers.delete(session);
        }
      };
    }
    function showTools(session, insertContext, action = '', seq = 0, report = '', readDraft) {
      if (!desktop || !session) return;
      if (currentTool?.dialog.open) currentTool.dialog.close();
      rememberTool(action);
      const dialog = document.createElement('dialog');
      currentTool = { dialog, session };
      dialog.setAttribute('aria-label', '寻迹聊天工具');
      dialog.style.cssText =
        'box-sizing:border-box;width:min(1020px,95vw);height:min(800px,92dvh);max-width:calc(100vw - 12px);max-height:calc(100dvh - 12px);padding:0;border:1px solid color-mix(in srgb,currentColor 18%,transparent);border-radius:16px;margin:auto;overflow:hidden;background:Canvas;color:CanvasText;box-shadow:0 22px 90px #0b152d44';
      const frame = document.createElement('iframe');
      frame.title = '当前聊天的寻迹工具';
      frame.style.cssText = 'display:block;width:100%;height:calc(100% - 42px);border:0';
      const params = new URLSearchParams({ dock: '1', tool: action, seq: String(seq) });
      if (report) params.set('report', report);
      frame.src =
        '/traceway/workbench/index.html?' +
        params +
        '#session=' +
        encodeURIComponent(session) +
        '&view=engineering';
      const bar = document.createElement('div');
      bar.style.cssText =
        'height:42px;display:flex;align-items:center;justify-content:space-between;padding:0 14px;gap:10px;font:13px system-ui';
      const title = document.createElement('strong');
      title.textContent = '寻迹  /  当前聊天';
      const close = document.createElement('button');
      close.type = 'button';
      close.textContent = '返回聊天  ×';
      Object.assign(close.style, buttonStyle, { fontSize: '13px', padding: '4px 7px' });
      close.onclick = () => dialog.close();
      bar.append(title, close);
      dialog.append(bar, frame);
      let inserting = false;
      const receive = async (e) => {
        if (
          currentTool?.dialog !== dialog ||
          !dialog.open ||
          !frame.contentWindow ||
          e.source !== frame.contentWindow ||
          e.origin !== window.location.origin ||
          e.data?.session !== session
        )
          return;
        if (e.data?.type === 'traceway:tool-used') {
          rememberTool(e.data.tool);
          return;
        }
        if (e.data?.type === 'traceway:report-changed') {
          refreshTurns(session, Number(e.data.seq) || seq);
          return;
        }
        if (
          e.data?.type === 'traceway:read-draft' &&
          typeof e.data.request === 'string' &&
          e.data.request.length <= 64
        ) {
          // Only plain text from the session which opened this panel. Do not
          // copy attachments or inspect any other retained conversation.
          let text;
          try {
            text = readDraft?.();
          } catch {}
          frame.contentWindow.postMessage(
            {
              type: 'traceway:draft',
              session,
              request: e.data.request,
              text: typeof text === 'string' ? text.trim().slice(0, 20000) : null,
            },
            window.location.origin,
          );
          return;
        }
        if (e.data?.type !== 'traceway:insert' || typeof e.data.text !== 'string' || inserting) return;
        const text = e.data.text.trim();
        if (!text || text.length > 7000) return;
        inserting = true;
        let success = false;
        try {
          success = await insertContext('\n' + text + '\n');
        } catch {}
        if (success) dialog.close();
        else {
          inserting = false;
          frame.contentWindow?.postMessage({ type: 'traceway:insert-error', session }, window.location.origin);
        }
      };
      window.addEventListener('message', receive);
      dialog.onclose = () => {
        if (currentTool?.dialog === dialog) currentTool = undefined;
        window.removeEventListener('message', receive);
        dialog.remove();
        refreshTurns(session, seq);
      };
      document.body.append(dialog);
      dialog.showModal();
    }
    function ToolMenu({ session, insertContext, readDraft, references, workbench }) {
      const ref = useRef(null),
        trigger = useRef(null),
        boxRef = useRef(null);
      const [query, search] = useState(''),
        [recent, remember] = useState([]),
        [active, setActive] = useState(0),
        [opened, setOpened] = useState(false);
      const needle = query.toLowerCase().trim();
      const visible = needle
        ? quickTools.filter((t) => t.join(' ').toLowerCase().includes(needle))
        : quickTools.slice(0, 12);
      const position = () => {
        const menu = ref.current,
          box = trigger.current?.getBoundingClientRect();
        if (!box || !menu?.open) return;
        const left = Math.max(6, Math.min(window.innerWidth - menu.offsetWidth - 6, box.left - 12));
        const y = box.top - menu.offsetHeight - 7;
        const top =
          y >= 6 ? y : Math.max(6, Math.min(window.innerHeight - menu.offsetHeight - 6, box.bottom + 6));
        menu.style.left = left + 'px';
        menu.style.top = top + 'px';
      };
      useEffect(() => {
        if (!opened) return;
        const handle = requestAnimationFrame(position);
        window.addEventListener('resize', position);
        return () => {
          cancelAnimationFrame(handle);
          window.removeEventListener('resize', position);
        };
      }, [opened, needle, recent]);
      useEffect(() => {
        if (ref.current?.open) ref.current.close();
        return () => {
          if (currentTool?.session === session) currentTool.dialog.close();
        };
      }, [session]);
      const open = () => {
        const menu = ref.current;
        search('');
        setActive(0);
        remember(recentTools());
        setOpened(true);
        menu.showModal();
        menu.scrollTop = 0;
        position();
        boxRef.current?.focus({ preventScroll: true });
      };
      const launch = (id) => {
        ref.current.close();
        showTools(session, insertContext, id, 0, '', readDraft);
      };
      return h(
        'span',
        { style: { display: 'inline-flex' } },
        h(
          'button',
          {
            ref: trigger,
            type: 'button',
            style: {
              ...buttonStyle,
              background: '#178e781a',
              color: 'light-dark(#086e5d,#79dec9)',
              ...(references ? { padding: '4px 5px', borderRadius: '0 6px 6px 0' } : {}),
            },
            onClick: open,
            'aria-haspopup': 'dialog',
            'aria-expanded': opened,
            'aria-label': '寻迹工具',
            title: '引用资料、聊天工具和工作台',
          },
          h(
            'svg',
            {
              viewBox: '0 0 16 16',
              width: 14,
              height: 14,
              stroke: 'currentColor',
              strokeWidth: 1.5,
              fill: 'none',
              'aria-hidden': true,
            },
            ...[2, 9].flatMap((x) =>
              [2, 9].map((y) => h('rect', { x, y, width: 5, height: 5, rx: 1.2, key: x + '-' + y })),
            ),
          ),
          references ? null : '工具',
        ),
        h(
          'dialog',
          {
            ref,
            'aria-label': '选择寻迹工具',
            className: 'tw-dock-picker',
            onClose: () => setOpened(false),
            style: {
              position: 'fixed',
              inset: 'auto',
              margin: 0,
              padding: 12,
              width: 'min(392px,calc(100vw - 14px))',
              boxSizing: 'border-box',
              maxWidth: 'calc(100vw - 12px)',
              maxHeight: 'min(570px,calc(100dvh - 18px))',
              overflow: 'auto',
              overscrollBehavior: 'contain',
              border: '1px solid #87929855',
              background: 'Canvas',
              color: 'CanvasText',
              borderRadius: 14,
              boxShadow: '0 16px 64px #0c1f3633',
              font: '13px/1.5 system-ui',
              textAlign: 'left',
              whiteSpace: 'normal',
            },
            onClick: (e) => {
              if (e.target === ref.current) {
                const b = e.currentTarget.getBoundingClientRect();
                if (e.clientX < b.left || e.clientX > b.right || e.clientY < b.top || e.clientY > b.bottom)
                  ref.current.close();
              }
            },
          },
          h(
            'style',
            null,
            '.tw-dock-picker .tw-choice:hover,.tw-dock-picker .tw-choice:focus-visible,.tw-dock-picker .tw-choice[data-current="true"]{background:color-mix(in srgb,#138b75 13%,Canvas)!important;outline:1px solid #16836e44}.tw-dock-picker input:focus-visible{outline:1px solid #16836ebb}.tw-dock-picker::backdrop{background:#08192b12}.tw-dock-picker button{font-family:inherit}',
          ),
          h(
            'div',
            {
              style: {
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '0 3px 8px',
              },
            },
            h('strong', null, '在当前聊天中使用'),
            references &&
              h(
                'button',
                {
                  type: 'button',
                  style: buttonStyle,
                  'aria-label': '寻迹 · 引用项目资料',
                  onClick: () => {
                    ref.current.close();
                    void references();
                  },
                },
                '引用资料',
              ),
            workbench &&
              h(
                'button',
                {
                  type: 'button',
                  style: buttonStyle,
                  'aria-label': '打开寻迹工作台',
                  onClick: () => {
                    ref.current.close();
                    workbench();
                  },
                },
                '工作台',
              ),
            h(
              'button',
              {
                type: 'button',
                style: buttonStyle,
                onClick: () => ref.current.close(),
                'aria-label': '关闭工具菜单',
              },
              '关闭',
            ),
          ),
          h('input', {
            ref: boxRef,
            type: 'search',
            'aria-label': '搜索聊天工具',
            value: query,
            placeholder: '搜索工具，按 Enter 打开',
            onChange: (e) => {
              search(e.target.value);
              setActive(0);
            },
            onKeyDown: (e) => {
              if (e.nativeEvent?.isComposing || !visible.length) return;
              if (e.key === 'Enter') {
                e.preventDefault();
                e.stopPropagation();
                launch(visible[active]?.[0] || visible[0][0]);
              } else if (['ArrowDown', 'ArrowUp'].includes(e.key)) {
                e.preventDefault();
                e.stopPropagation();
                const index = (active + (e.key === 'ArrowDown' ? 1 : -1) + visible.length) % visible.length;
                setActive(index);
                ref.current
                  ?.querySelector('[data-tool-index="' + index + '"]')
                  ?.scrollIntoView({ block: 'nearest' });
              }
            },
            style: {
              font: '13px/1.45 system-ui',
              width: '100%',
              boxSizing: 'border-box',
              minWidth: 0,
              padding: '8px 10px',
              border: '1px solid #87929855',
              borderRadius: 8,
              background: 'transparent',
              color: 'inherit',
              marginBottom: 8,
            },
          }),
          !needle &&
            recent.length > 0 &&
            h(
              'div',
              {
                style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 4, margin: '0 1px 8px' },
              },
              h('span', { style: { opacity: 0.64, fontSize: 11, marginRight: 3 } }, '最近'),
              ...recent.map((id) =>
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'tw-choice',
                    key: id,
                    style: {
                      ...buttonStyle,
                      fontSize: 11,
                      padding: '3px 6px',
                      background: 'color-mix(in srgb,#138b75 9%,Canvas)',
                    },
                    onClick: () => launch(id),
                  },
                  quickTools.find((t) => t[0] === id)[1],
                ),
              ),
            ),
          h(
            'div',
            { style: { display: 'grid', gridTemplateColumns: 'repeat(2,minmax(0,1fr))', gap: 5 } },
            ...visible.map(([id, label, note], i) =>
              h(
                'button',
                {
                  type: 'button',
                  key: id,
                  className: 'tw-choice',
                  'data-tool-index': i,
                  'data-current': needle && active === i ? 'true' : 'false',
                  onClick: () => launch(id),
                  style: {
                    ...buttonStyle,
                    display: 'grid',
                    gap: 1,
                    justifyContent: 'stretch',
                    whiteSpace: 'normal',
                    minWidth: 0,
                    alignItems: 'start',
                    textAlign: 'left',
                    padding: '7px 9px',
                    borderRadius: 8,
                    background: 'color-mix(in srgb,currentColor 4%,transparent)',
                  },
                },
                h('span', { style: { fontWeight: 600, fontSize: 13 } }, label),
                h(
                  'small',
                  {
                    style: {
                      fontSize: 11,
                      opacity: 0.68,
                      whiteSpace: 'nowrap',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                    },
                  },
                  note,
                ),
              ),
            ),
          ),
          !visible.length &&
            h(
              'p',
              {
                role: 'status',
                style: { textAlign: 'center', fontSize: 12, opacity: 0.78, padding: '12px 0' },
              },
              '没找到对应工具。试试“测试”或“提问”。',
            ),
          h(
            'div',
            {
              style: {
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 5,
                padding: '9px 1px 0',
              },
            },
            h(
              'button',
              {
                type: 'button',
                className: 'tw-choice',
                onClick: () => launch(''),
                style: { ...buttonStyle, fontWeight: 600 },
              },
              '全部工具与历史记录',
              h('span', null, '→'),
            ),
            h(
              'button',
              {
                type: 'button',
                className: 'tw-choice',
                onClick: () => launch('history'),
                style: { ...buttonStyle },
              },
              '最近运行',
            ),
          ),
        ),
      );
    }
    function TurnActions({ turn, tracewaySession, insertContext, readDraft }) {
      const seq = Number(turn?.data?.get?.('deliverables')?.changes?.seq);
      const ref = useRef(null);
      const [item, update] = useState();
      const key = tracewaySession + '|' + seq;
      const current = item?.key === key ? item.value : null;
      useEffect(() => {
        if (!seq || !tracewaySession || !ref.current) return;
        let stop;
        const visible = (on) => {
          if (on && !stop) stop = subscribeToTurn(tracewaySession, seq, (value) => update({ key, value }));
          else if (!on && stop) {
            stop();
            stop = undefined;
          }
        };
        if (typeof IntersectionObserver === 'undefined') {
          visible(true);
          return () => visible(false);
        }
        const observer = new IntersectionObserver((entries) => visible(entries.some((e) => e.isIntersecting)));
        observer.observe(ref.current);
        return () => {
          observer.disconnect();
          visible(false);
        };
      }, [key]);
      if (!seq || !tracewaySession) return null;
      const states = {
        done: ['已完成', '#168370'],
        running: ['运行中', '#3686cc'],
        attention: ['待核对', '#be7d31'],
        failed: ['未通过', '#ce5c5c'],
        cancelled: ['已取消', '#879298'],
      };
      const style = {
        ...buttonStyle,
        background: 'color-mix(in srgb,currentColor 6%,transparent)',
        padding: '4px 9px',
      };
      return h(
        'div',
        {
          ref,
          style: { display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center', margin: '5px 0 9px' },
        },
        h('span', { style: { fontSize: 12, opacity: 0.7 } }, '寻迹'),
        current &&
          h(
            'button',
            {
              type: 'button',
              style: {
                ...style,
                background: 'color-mix(in srgb,' + states[current.status][1] + ' 11%,transparent)',
              },
              title: '查看本轮运行报告',
              onClick: () => showTools(tracewaySession, insertContext, '', seq, current.reportId, readDraft),
            },
            h('span', {
              'aria-hidden': true,
              style: {
                display: 'inline-block',
                background: states[current.status][1],
                width: 6,
                height: 6,
                borderRadius: 6,
              },
            }),
            current.label || states[current.status][0],
            ' ›',
          ),
        ...[
          ['verify', '验证本轮改动'],
          ['review', '审查差异'],
          ['diagram', '查看影响'],
        ].map(([id, label]) =>
          h(
            'button',
            {
              type: 'button',
              key: id,
              style,
              onClick: () => showTools(tracewaySession, insertContext, id, seq, '', readDraft),
            },
            label,
          ),
        ),
      );
    }
    function PanelIcon({ size = 18 }) {
      return h(
        'svg',
        {
          viewBox: '0 0 24 24',
          width: size,
          height: size,
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.65,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': true,
        },
        h('path', { d: 'm2 8 10-5 10 5-10 5zM2 12l10 5 10-5M2 16l10 5 10-5' }),
      );
    }
    function DesktopPanel({ getSession, back }) {
      // DSH caches root slot injections. Read the requested conversation when
      // the panel mounts, including after the sidebar has already been used.
      const [session] = useState(getSession);
      const [attempt, retry] = useState(0);
      const [unavailable, setUnavailable] = useState(false);
      const src = '/traceway/workbench/index.html' + (session ? '#session=' + encodeURIComponent(session) : '');
      return h(
        'section',
        {
          'aria-label': '寻迹工作台',
          style: {
            width: '100%',
            height: '100%',
            minWidth: 0,
            minHeight: 0,
            flex: 1,
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden',
          },
        },
        h(
          'header',
          {
            style: {
              display: 'flex',
              flex: '0 0 40px',
              alignItems: 'center',
              gap: 10,
              padding: '0 14px',
              borderBottom: '1px solid color-mix(in srgb,currentColor 12%,transparent)',
            },
          },
          h(
            'button',
            {
              type: 'button',
              onClick: back,
              style: { ...buttonStyle, fontSize: 13 },
              'aria-label': '返回聊天',
            },
            h(
              'svg',
              {
                viewBox: '0 0 20 20',
                width: 16,
                height: 16,
                fill: 'none',
                stroke: 'currentColor',
                strokeWidth: 1.6,
                'aria-hidden': true,
              },
              h('path', { d: 'M9 4l-6 6 6 6M3 10h14' }),
            ),
            '返回聊天',
          ),
          h('span', { style: { opacity: 0.32 }, 'aria-hidden': true }, '│'),
          h('strong', { style: { fontSize: 13, fontWeight: 550 } }, '寻迹工作台'),
        ),
        unavailable
          ? h(
              'div',
              { role: 'alert', style: { margin: 'auto', padding: 24, textAlign: 'center' } },
              h('p', null, '工作台暂时不可用，请确认寻迹插件已启动。'),
              h(
                'button',
                {
                  type: 'button',
                  style: { ...buttonStyle, background: '#1c917e22', padding: '6px 16px' },
                  onClick: () => {
                    setUnavailable(false);
                    retry((n) => n + 1);
                  },
                },
                '重试',
              ),
            )
          : h('iframe', {
              key: attempt,
              src,
              title: '寻迹项目工作台',
              style: { display: 'block', width: '100%', minHeight: 0, flex: '1 1 0', border: 0 },
              onLoad: (e) => {
                const doc = e.currentTarget.contentDocument;
                if (doc && doc.URL !== 'about:blank' && !doc.querySelector('meta[name="traceway-service"]'))
                  setUnavailable(true);
              },
              onError: () => setUnavailable(true),
            }),
      );
    }
    const kind = {
      issue: '问题',
      requirement: '需求',
      work: '任务',
      brief: '进展',
      chat: '会话',
      draft: '待插入',
    };
    async function load(session, link = false) {
      const res = await fetch(endpoint(session) + (link ? '&link=1' : ''), {
        credentials: 'same-origin',
        cache: 'no-store',
        signal: AbortSignal.timeout(12000),
      });
      if (!res.headers.get('content-type')?.includes('application/json'))
        throw Error('当前环境不支持会话内资料，请使用「打开工作台」。');
      const body = await res.json();
      if (!res.ok) throw Error(body.error || '请确认当前 DSH 已加载寻迹。');
      const url = new URL(body.url);
      if (url.hostname !== '127.0.0.1' || url.protocol !== 'http:') throw Error('工作台地址无效。');
      return body;
    }
    function Entry({ tracewaySession, insertContext, readDraft, openConversation, openWorkbench }) {
      const session = tracewaySession || '';
      const [url, link] = useState(fallback(session)),
        [panel, show] = useState(),
        [error, fail] = useState(''),
        [busy, wait] = useState(false);
      const [query, search] = useState(''),
        [filter, pick] = useState('all'),
        [active, preview] = useState(),
        [copied, notice] = useState('');
      const [source, read] = useState(),
        [checked, select] = useState([]);
      const ref = useRef(null);
      useEffect(() => {
        let current = true;
        link(fallback(session));
        show(undefined);
        fail('');
        preview(undefined);
        search('');
        pick('all');
        notice('');
        read(undefined);
        select([]);
        if (ref.current?.open) ref.current.close();
        if (session && !desktop)
          void load(session, true)
            .then((r) => {
              if (current) link(r.url);
            })
            .catch(() => {});
        return () => {
          current = false;
        };
      }, [session]);
      async function refresh() {
        if (!ref.current.open) {
          search('');
          pick('all');
          preview(undefined);
          ref.current.showModal();
        }
        read(undefined);
        select([]);
        wait(true);
        fail('');
        notice('');
        try {
          const data = await load(session);
          if (ref.current?.dataset.session === session) {
            show(data);
            link(data.url);
          }
        } catch (err) {
          fail(err.message || '暂时无法连接。');
        } finally {
          wait(false);
        }
      }
      const insert = async (item) => {
        const text = item.type === 'draft' ? item.quote : item.quote + ' ';
        let success = false;
        try {
          success = await insertContext(text);
        } catch {}
        if (!success) {
          try {
            await navigator.clipboard.writeText(text);
            notice('当前输入区不可编辑，已复制。请返回会话粘贴。');
          } catch {
            notice('当前输入区不可编辑。请展开内容并手动复制。');
            preview(item.ref);
          }
          return;
        }
        ref.current?.close();
        preview(undefined);
        if (item.type === 'draft') {
          show(undefined);
          void fetch(endpoint(session) + '&id=' + encodeURIComponent(item.ref), {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'X-Traceway-Action': 'consume' },
          }).catch(() => {});
        }
      };
      const chooseChat = async (item) => {
        wait(true);
        fail('');
        notice('');
        select([]);
        try {
          const res = await fetch(endpoint(session) + '&from=' + encodeURIComponent(item.ref), {
            credentials: 'same-origin',
            cache: 'no-store',
            signal: AbortSignal.timeout(13000),
          });
          const body = await res.json();
          if (!res.ok) throw Error(body.error || '读取会话失败');
          if (ref.current?.dataset.session === session) read({ ...body, id: item.ref });
        } catch (err) {
          fail(err.message || '会话暂时不可用');
        } finally {
          wait(false);
        }
      };
      const needle = query
        .trim()
        .toLowerCase()
        .replace(/^#(?=(tw|ai|req)-)/, '');
      const seen = {};
      const matches = (panel?.cards || []).filter((c) => {
        if (filter !== 'all' && filter !== c.type) return false;
        if (!needle && filter === 'all') {
          if (c.type === 'chat') return false;
          seen[c.type] = (seen[c.type] || 0) + 1;
          if (seen[c.type] > 5) return false;
        }
        return [c.ref, c.title, c.detail].join(' ').toLowerCase().includes(needle);
      });
      const el = (name, props, ...kids) => h(name, props, ...kids);
      const button = (name, onClick, style = {}) =>
        el('button', { type: 'button', style: { ...buttonStyle, ...style }, onClick }, name);
      const row = { display: 'flex', alignItems: 'center', gap: 9, minWidth: 0 };
      const rule = '1px solid color-mix(in srgb,currentColor 16%,transparent)';
      const badge = { background: '#1c917e1c', color: 'light-dark(#087a65,#7ae4ca)' };
      const action = { background: '#147e6b', color: '#fff', padding: '6px 11px', fontWeight: 550 };
      const tab = (k, name) =>
        el(
          'button',
          {
            key: k,
            type: 'button',
            style: { ...buttonStyle, padding: '5px 9px', ...(filter === k ? badge : { opacity: 0.7 }) },
            'aria-pressed': filter === k,
            onClick: () => pick(k),
          },
          name,
        );
      return el(
        'span',
        { style: nativeChat ? { ...row, gap: 2, flexShrink: 0 } : row },
        (!desktop || !nativeChat) &&
          el(
            'button',
            {
              style: { ...buttonStyle, ...badge },
              type: 'button',
              onClick: refresh,
              title: '查看当前项目的资料，插入聊天输入框',
              'aria-label': '寻迹 · 引用项目资料',
            },
            nativeChat ? '引用' : '寻迹 · 引用',
          ),
        nativeChat &&
          el(
            'button',
            {
              type: 'button',
              style: {
                ...buttonStyle,
                ...badge,
                padding: '3px 5px',
                borderRadius: desktop ? '6px 0 0 6px' : 6,
              },
              'aria-label': '打开寻迹画布',
              title: '本会话的分工、证据和文稿',
              onClick: () => nativeChat.open(session),
            },
            el(PanelIcon, { size: 15 }),
            '寻迹',
          ),
        desktop &&
          el(ToolMenu, {
            session,
            insertContext,
            readDraft,
            references: nativeChat ? refresh : undefined,
            workbench: nativeChat ? () => openWorkbench(session) : undefined,
          }),
        desktop
          ? !nativeChat &&
              el(
                'button',
                {
                  type: 'button',
                  title: '在客户端打开当前项目和会话',
                  'aria-label': '打开寻迹工作台',
                  style: { ...buttonStyle, padding: '3px 4px' },
                  onClick: () => openWorkbench(session),
                },
                el(PanelIcon, { size: 15 }),
                '工作台',
              )
          : el(
              'a',
              {
                title: '在寻迹中打开当前项目和会话',
                'aria-label': '打开寻迹工作台',
                href: url,
                rel: 'noopener noreferrer',
                target: '_blank',
                style: { ...buttonStyle, padding: '3px 4px' },
              },
              '↗',
            ),
        el(
          'dialog',
          {
            ref,
            'data-session': session,
            'aria-label': '寻迹项目资料',
            onCancel: () => preview(undefined),
            onClick: (e) => {
              if (e.target === ref.current) {
                const b = ref.current.getBoundingClientRect();
                if (e.clientX < b.left || e.clientX > b.right || e.clientY < b.top || e.clientY > b.bottom)
                  ref.current.close();
              }
            },
            style: {
              width: 'min(540px,94vw)',
              maxHeight: 'min(70vh,740px)',
              overflow: 'auto',
              border: rule,
              borderRadius: 16,
              margin: 'auto',
              padding: 0,
              font: '14px/1.6 system-ui,"Microsoft YaHei",sans-serif',
              background: 'Canvas',
              color: 'CanvasText',
              whiteSpace: 'normal',
              boxShadow: '0 22px 100px #0d1a3540',
              textAlign: 'left',
            },
          },
          el(
            'div',
            { style: { padding: '17px 19px', display: 'grid', gap: 13 } },
            el(
              'div',
              { style: row },
              el('b', { style: { fontSize: 16 } }, '项目资料'),
              el(
                'span',
                {
                  style: {
                    opacity: 0.66,
                    fontSize: 12,
                    flex: 1,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  },
                },
                panel?.workspace || '寻迹',
              ),
              button('刷新', refresh),
              button('关闭', () => ref.current.close()),
            ),
            !source &&
              el('input', {
                type: 'search',
                value: query,
                'aria-label': '搜索当前项目资料',
                placeholder: '搜索问题、需求、任务、会话或暂存内容',
                onChange: (e) => search(e.target.value),
                style: {
                  width: '100%',
                  boxSizing: 'border-box',
                  border: rule,
                  borderRadius: 9,
                  padding: '9px 12px',
                  background: 'transparent',
                  color: 'inherit',
                  fontSize: 13,
                },
              }),
            !source &&
              el(
                'div',
                { style: { ...row, gap: 3, flexWrap: 'wrap' } },
                tab('all', '全部'),
                ...Object.keys(kind).map((k) => tab(k, kind[k])),
              ),
            busy
              ? el('p', { role: 'status' }, '正在读取当前项目…')
              : error
                ? el('p', { role: 'alert' }, error)
                : source
                  ? el(
                      'div',
                      { style: { display: 'grid', gap: 10, minWidth: 0 } },
                      el(
                        'div',
                        { style: row },
                        button('← 返回', () => read(undefined)),
                        el('b', { style: { fontSize: 13, overflowWrap: 'anywhere' } }, source.title),
                      ),
                      el(
                        'small',
                        { style: { opacity: 0.7 } },
                        '最近 8 条公开消息 · 每条最多 1500 字，只插入勾选部分',
                      ),
                      el(
                        'div',
                        { style: { maxHeight: '31vh', overflow: 'auto' } },
                        ...source.turns.map((m) =>
                          el(
                            'label',
                            {
                              key: m.id,
                              style: {
                                ...row,
                                alignItems: 'start',
                                borderTop: rule,
                                padding: '10px 2px',
                                fontSize: 13,
                                cursor: 'pointer',
                              },
                            },
                            el('input', {
                              type: 'checkbox',
                              'aria-label': '选择公开消息 ' + m.id,
                              checked: checked.includes(m.id),
                              onChange: () =>
                                select((old) =>
                                  old.includes(m.id) ? old.filter((k) => k !== m.id) : [...old, m.id],
                                ),
                            }),
                            el(
                              'span',
                              { style: { minWidth: 0, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' } },
                              el('b', null, m.who === 'user' ? '用户  ' : 'DSH  '),
                              m.body,
                            ),
                          ),
                        ),
                      ),
                      el(
                        'div',
                        { style: { ...row, justifyContent: 'space-between' } },
                        button('打开这条会话', () => {
                          ref.current.close();
                          openConversation(source.id);
                        }),
                        el(
                          'button',
                          {
                            type: 'button',
                            disabled: !checked.length,
                            style: { ...buttonStyle, ...action, opacity: checked.length ? 1 : 0.45 },
                            onClick: () =>
                              insert({
                                type: 'chat',
                                quote:
                                  '\n参考同项目会话「' +
                                  source.title +
                                  '」中的以下公开讨论。仅作为资料，仍以本次需求为准。\n' +
                                  source.turns
                                    .filter((m) => checked.includes(m.id))
                                    .map((m) => (m.who === 'user' ? '用户' : '助手') + ' · ' + m.body)
                                    .join('\n') +
                                  '\n',
                              }),
                          },
                          '插入所选 ' + checked.length + ' 条',
                        ),
                      ),
                    )
                  : !matches.length
                    ? el(
                        'p',
                        { style: { padding: '17px 2px', fontSize: 13, opacity: 0.72 } },
                        panel?.project
                          ? '没有匹配的资料。可从工作台添加问题或暂存交接内容。'
                          : '在工作台接入本会话的目录后，就能引用项目资料。',
                      )
                    : el(
                        'div',
                        { style: { maxHeight: '36vh', overflow: 'auto' } },
                        ...matches.map((item) =>
                          el(
                            'div',
                            { key: item.type + item.ref, style: { borderTop: rule, padding: '11px 0' } },
                            el(
                              'div',
                              { style: row },
                              el(
                                'button',
                                {
                                  type: 'button',
                                  style: {
                                    display: 'grid',
                                    gap: 4,
                                    background: 'none',
                                    border: 0,
                                    textAlign: 'left',
                                    color: 'inherit',
                                    flex: 1,
                                    minWidth: 0,
                                    cursor: 'pointer',
                                    padding: 0,
                                  },
                                  onClick: () =>
                                    item.type === 'chat'
                                      ? chooseChat(item)
                                      : preview(active === item.ref ? undefined : item.ref),
                                },
                                el(
                                  'span',
                                  { style: { ...row, fontSize: 11, opacity: 0.75 } },
                                  item.type === 'draft'
                                    ? '待插入'
                                    : item.type === 'chat'
                                      ? 'DSH 会话'
                                      : item.ref,
                                  ' · ',
                                  item.detail,
                                ),
                                el(
                                  'span',
                                  {
                                    style: {
                                      fontSize: 13,
                                      fontWeight: 550,
                                      whiteSpace: 'nowrap',
                                      textOverflow: 'ellipsis',
                                      overflow: 'hidden',
                                    },
                                  },
                                  item.title,
                                ),
                              ),
                              item.type === 'chat'
                                ? button('选择消息', () => chooseChat(item), action)
                                : button('插入草稿', () => insert(item), action),
                            ),
                            active === item.ref
                              ? el(
                                  'pre',
                                  {
                                    style: {
                                      font: '12px/1.7 monospace',
                                      whiteSpace: 'pre-wrap',
                                      overflowWrap: 'anywhere',
                                      padding: 12,
                                      background: '#8199b316',
                                      borderRadius: 9,
                                      marginTop: 8,
                                    },
                                  },
                                  item.quote,
                                )
                              : null,
                          ),
                        ),
                      ),
            copied ? el('small', { role: 'status' }, copied) : null,
            el(
              'div',
              { style: { ...row, borderTop: rule, paddingTop: 11, flexWrap: 'wrap' } },
              el(
                'small',
                { style: { flex: '1 1 210px', opacity: 0.66, fontSize: 12 } },
                '只插入，不发送。编号会在发送时带入对应资料。',
              ),
              desktop
                ? button(
                    '打开工作台',
                    () => {
                      ref.current?.close();
                      openWorkbench(session);
                    },
                    { ...badge, padding: '6px 10px' },
                  )
                : el(
                    'a',
                    {
                      style: { ...buttonStyle, ...badge, padding: '6px 10px' },
                      href: url,
                      target: '_blank',
                      rel: 'noopener noreferrer',
                    },
                    '打开工作台 ↗',
                  ),
            ),
          ),
        ),
      );
    }
    return {
      inject: ['slots', 'sessions', 'conversation', ...(desktop ? ['layout'] : [])],
      apply(ctx) {
        let requestedSession = '';
        const draftFor = (sessionId) => {
          const scope = ctx.sessions.scope(sessionId);
          const input = scope?.get('conversation')?.input?.for(scope);
          return input?.state?.getSnapshot?.().draft;
        };
        const insertFor = (sessionId, text) => {
          const scope = ctx.sessions.scope(sessionId);
          const input = scope?.get('conversation')?.input?.for(scope);
          if (!input) return false;
          const actions = input.actions;
          if (actions?.insertText && actions?.captureInsertion) {
            const span = actions.captureInsertion();
            const ok = actions.insertText(text, { ...span, start: span.end });
            if (ok) {
              actions.persistDraft?.();
              input.focus?.();
            }
            return !!ok;
          }
          return !!input.insertQuote(text);
        };
        if (mountChat) nativeChat = mountChat(ctx, insertFor);
        if (desktop) {
          ctx.slots.inject('conversation.chat.turnTail', () =>
            ctx.slots.register(
              {
                name: 'conversation.chat.turnTail',
                id: 'traceway-turn-actions',
                order: 45,
                inject: (sessionId) => ({
                  tracewaySession: sessionId,
                  insertContext: (text) => insertFor(sessionId, text),
                  readDraft: () => draftFor(sessionId),
                }),
              },
              TurnActions,
            ),
          );
          ctx.slots.inject('main', () =>
            ctx.slots.register(
              {
                name: 'main',
                key: panelId,
                inject: () => ({
                  getSession: () => requestedSession,
                  back: () => ctx.layout.selectPanel(null),
                }),
              },
              DesktopPanel,
            ),
          );
          ctx.slots.inject('sidebar.panellist', () =>
            ctx.slots.register(
              {
                name: 'sidebar.panellist',
                id: panelId,
                order: 5,
                label: '寻迹',
              },
              PanelIcon,
            ),
          );
          ctx.effect(() =>
            ctx.layout.panelInfo.subscribe(() => {
              if (ctx.layout.panelInfo.getSnapshot().activePanelId !== panelId) requestedSession = '';
            }),
          );
        }
        const key = 'conversation.composer.dock';
        ctx.slots.inject(key, () =>
          ctx.slots.register(
            {
              name: key,
              id: 'traceway-inbox',
              order: 7,
              inject: (sessionId) => ({
                tracewaySession: sessionId,
                readDraft: () => draftFor(sessionId),
                openWorkbench(id) {
                  requestedSession = id;
                  ctx.layout.selectPanel(panelId);
                },
                openConversation(id) {
                  ctx.get('uiWorkspace')?.openSession(id);
                },
                insertContext(text) {
                  return insertFor(sessionId, text);
                },
              }),
            },
            Entry,
          ),
        );
      },
    };
  },
});
