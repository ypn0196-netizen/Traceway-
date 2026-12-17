# 寻迹在 DSH 桌面端值得做的十项开发辅助功能

**建议先做「本轮验证」**。用户继续在 DSH 聊天里提需求。改完代码后，回复下方显示受影响的文件、建议运行的检查、实际结果和遗漏项。失败时可以把精简错误带回当前草稿。只读对话保持安静，日常操作无需另开浏览器。

评估日期为 2026 年 12 月 15 日。依据为本机 DSH `0.3.0-rc.2`、寻迹 `1.1.0-desktop.2`、已安装的 Lens `0.5.0` 及本工作区源码。优先级按日常使用频率、与现有能力的差距、实现风险和可验证性判断。以下排期属于建议，本轮没有给日用客户端启用新钩子。

> 以下为 1.1 版的评估快照。已交付的能力及实际限制见 [1.2 聊天工具指南](docs/聊天工具与专家协作.md)。

## 1. 先解决一次真实的误判

在这个仓库改了 `traceway/src/server/dsh-web.ts`，从仓库根目录运行 `pnpm test`，即使全绿也没有检查这次改动。根目录 [Vitest 配置](../vitest.config.ts) 只匹配 `packages/*/src/**/*.test.ts`，寻迹有[独立的脚本](package.json)和[工作区](pnpm-workspace.yaml)。

在 DSH 里可以把这次改动呈现成下面的样子。示例中的运行结果来自本次本机检查，卡片是设计示意。

> **本轮验证　·　寻迹桌面端**  
> `src/server/dsh-web.ts` 关联 `tests/desktop.test.ts`  
> 桌面专项　2/2 通过　｜　全量单测　54/54 通过，已包含前两项  
> 本次单测没有验证桌面窗口中的实际点击和布局。  
> **查看差异**　**运行相关检查**　**把结果填入草稿**

这比单纯增加一张 Diff 卡片更有用。DSH 已能展示逐轮文件差异，寻迹还可以告诉用户此次检查覆盖了哪个项目、对应哪条需求、哪里还缺验证。可复用 [DSH 改动记录器](https://raw.githubusercontent.com/deepseek-ai/deepseek-harness/master/packages/deliverables/workspace-changes/README.zh.md)和[原生回复末尾插槽](https://raw.githubusercontent.com/deepseek-ai/deepseek-harness/master/packages/client/ui-deliverables/src/client/index.ts)。

## 2. 十个方向如何取舍

P0 进入第一版。P1 在第一版验证有用后跟进。P2 需要具体项目或重复场景支撑。成本是相对工作量，指下表限定的首版范围。

| 方向 | 价值与成本 | 已经有什么 | 最小可用实现与边界 |
| --- | --- | --- | --- |
| 1. 项目规范与脚手架 | 规范 P0，低。模板 P2，中 | DSH 可加载项目指令，寻迹已有路径、关键词、角色规则 | 在改动旁显示命中的约定和来源，提示遗漏的配套文件。某类模块反复创建时，再从一份认可的模板生成文件预览，列出重名冲突，由用户决定写入。 |
| 2. 数据库与接口契约 | P2，中高。前后端频繁错配时前移 | Lens 已能解析部分 OpenAPI 路径和字段，寻迹能索引路由 | 先比较接口路径、方法和必填字段，标出增删。选定 OpenAPI 作为对外契约后再复用生成器。Prisma 负责数据层，公开 DTO 要单独定义允许暴露的字段。 |
| 3. 环境与依赖诊断 | P0，低 | 寻迹能解析报错，缺少运行前检查 | 从改动文件向上识别包、工作区和锁文件，核对 Node、包管理器、依赖和可用脚本。端口按需检查，仅报告缺失的变量名。先给修复建议，不自行改环境、装依赖或停进程。 |
| 4. 敏感文件与高风险操作 | P1，价值高，成本中高 | DSH 有工具审批、执行守卫和沙箱，寻迹规则主要提供提示 | 首先记录拟触碰的受保护路径。明确禁止的动作由守卫拒绝，存在合理用途的操作交给审批。区分生产配置、样例和正常的锁文件更新。命令文本匹配只能提供风险线索。 |
| 5. 改完即测 | **P0，价值最高，成本中** | 寻迹已有协作任务、日志识别和复测记录，尚缺自动收集的测试进程证据 | 每轮按子项目合并检查，默认给出一键运行。记录命令、执行目录、退出码、耗时、用例统计、代码指纹和脱敏错误。失败可回填草稿。先不开放无限重试和自动改码。 |
| 6. Git Worktree 与提交 | P2，成本高。多路并行写代码时价值上升 | DSH 有可选的变更请求与工作树插件，Lens 源码有分支与合并流程 | 先做基线检查和提交说明草稿。按任务保存仓库、分支、基准提交、独立目录及会话。只在第二个写入者出现时建议隔离，合并前校验基线、冲突和测试。 |
| 7. 项目地图 | P1，低至中 | 寻迹已有索引、路由、依赖、检索与 `traceway_architecture` | 依据当前目标和实际改动，按需取入口、直接调用者、关联测试及少量规则，附文件位置。只在相关文件变化时更新。静态关系标成候选，避免把整张图重复放进对话。 |
| 8. 阶段记忆 | P1，低至中 | 已有 `#项目进展`、确认过的需求、人工验收记录 | 在验收时提议保存一条决定，附适用范围、原因、证据、来源会话与版本。确认后才能召回，新决定能取代旧决定。先存本机，团队共享时再导出 Markdown。 |
| 9. Diff 与局部撤销 | 查看 P0，低。撤销 P2，高 | DSH 有每轮 Diff，寻迹有任务文件指纹和某行附近的 Git 差异 | 在原有差异旁标出本次验证、相关需求和范围外改动。撤销需有可恢复的前像、当前内容校验和反向补丁预览。后续有人编辑、文件过大或归属不清时停下来，不用 HEAD 覆盖文件。 |
| 10. 前后端联调 | P2，中高。接口项目可提前 | 寻迹已有请求失败、复现线索、演练和复测比较 | 从一条已有问题生成本地测试请求草稿，用户核对目标与参数后执行。首版限已授权测试服务，默认无凭据、关闭重定向。下单、付款、删除等有副作用的请求不自动重放。 |

**选择标准。** 如果每天都在不同项目里让 AI 改代码，先解决选错目录、漏跑测试与重复贴错误。如果主要工作是反复创建同构业务模块，可把一份脚手架模板提前。若核心成本来自多路同时写代码，优先验证工作树。三者可通过一周的实际操作记录区分。

## 3. 本机验证过的接口

用 DSH 随附运行时启动了两份隔离测试宿主，各自使用临时数据目录、临时示例项目和本地固定回复模型。加载的是桌面适配包的 Host 逻辑。用户现有项目、聊天、账号与桌面配置均未参与这五轮测试。没有调用付费模型，也没有测试生产数据库、外网请求或真实自动修复效果。

| 实验 | 实际结果 | 对设计的影响 |
| --- | --- | --- |
| Git 项目中读一次、写入再编辑同一文件、拒绝另一次写入 | 4 个最终工具结果，1 份变更摘要，只有 `example.ts`，可取回 1 段文本差异。被拒文件未创建 | 按净变更选测，不按工具调用计数 |
| 非 Git 目录重复以上操作 | 同样拿到 1 份摘要。改用 `ctx.tools.guard` 后，指定的测试文件仍未创建 | 普通目录可支持 DSH 文件工具。缺少 Git 时，不能保证记录所有外部进程写入 |
| 两种目录各执行一轮只读操作 | 都有工具结果，都没有变更摘要 | 只读轮次不弹检查卡片 |
| 非 Git 目录同一轮把 42 改为 43，随后改回 42 | 两次编辑成功，最终没有变更摘要 | 内容恢复原状时不用重复检查 |
| 在两次变更通知中读取摘要 | 事件数据仅含 `turn`。同步读取均为空，下一微任务均可读 | 先保存会话、轮次和事件序号，再延迟读取。仍缺失时有限重试并说明覆盖不足 |

关键区别可从 [DSH 工具执行流水线](https://deepseek-harness.github.io/deepseek-harness/reference/tool-execution-pipeline)、[工具契约](https://deepseek-harness.github.io/deepseek-harness/reference/subsystems/tools)和[改动记录器源码](https://raw.githubusercontent.com/deepseek-ai/deepseek-harness/master/packages/deliverables/workspace-changes/src/recorder.ts)核对。

- `tools/pre-execute` 适合提出审批、拒绝或交给已有策略。明确禁止的调用可用 `ctx.tools.guard` 增加只会收紧权限的检查。`tools/post-execute` 可以处理返回结果，已经发生的磁盘写入不会随结果变化而撤销。
- `tools/result` 用于观察最终工具结果。在本次测试中，被拒绝的写入也触发了后置和结果事件。`fs/write-intent`、`fs/edit-intent`、`fs/delete-intent` 反映操作意图，不能证明已经写入。文件工具和 Shell 的覆盖范围须分别验证。[文件系统接口](https://deepseek-harness.github.io/deepseek-harness/reference/subsystems/filesystem)及[进程沙箱边界](https://deepseek-harness.github.io/deepseek-harness/reference/subsystems/sandbox)有详细说明。
- 在 `session/event` 中筛选 `workspace/changes`，使用 `ctx.workspaceChanges.summary(sessionId, event.seq)` 获取摘要。需要展开时再调用 `diff(sessionId, seq, fileIndex, signal)`。同一轮有更新时保留最新序号。测试运行还要等轮次结束，兼容变更通知晚到。
- 记录器面向顶层轮次，摘要和差异随宿主会话释放而失效。共享目录可能混入外部编辑。保留脱敏摘要和检查证据，避免保存完整源码。缺少能力、超限或快照失败要显示覆盖范围，不能把缺数据解释成全部通过。

## 4. 第一版如何落地

**范围**　先支持 Windows DSH 桌面端、Node.js 和 pnpm 项目。复用现有寻迹入口。普通聊天无需先建协作任务，已经有关联任务时自动挂接证据。

1. **识别变更和项目。** 在 [plugin.ts](src/server/plugin.ts) 的会话事件监听器中保留 `event.seq`。按会话和轮次合并，用摘要里的 `cwd` 解析相对路径。校验真实路径、工作树和所属包，跨项目分组。没有宿主摘要时可用[任务指纹](src/server/team.ts)提供范围较宽的对照，界面注明来源。
2. **推荐检查。** 结合 [indexer.ts](src/server/indexer.ts)、[context.ts](src/server/context.ts) 和项目脚本。先用项目显式映射，再用测试直接导入和文件名线索。改了公共库、锁文件、配置或无法判断时扩大检查范围。标出为什么推荐，允许用户改选。
3. **收集可核对的结果。** 通过宿主允许的执行能力运行已确认的检查，限制超时、并发和输出长度，支持取消。仓库声明提供建议，执行授权保存在仓库之外。首次运行或脚本、依赖、目标目录变化时重新核实。项目脚本可以运行任意代码，不能只按脚本名授权。若宿主无法提供合适的执行权限，只生成命令供核对。
4. **绑定到当时的代码。** 用项目、实际工作目录、会话、轮次、检查定义和输入指纹记录结果。运行中有新改动则标记原结果过期。区分未运行、运行中、通过、失败、已取消、过期和覆盖不完整。退出码、用例统计、模型自述和人工验收分别呈现。测试失败不自动认定为本轮引入。
5. **把结果就地交给用户。** 在 [client.js](plugin/client.js) 通过 `conversation.chat.turnTail` 展示一行摘要，复用 `conversation.composer.dock` 和「寻迹 · 引用」插入草稿。失败时用 [logs.ts](src/server/logs.ts) 提取少量报错，在 [privacy.ts](src/shared/privacy.ts) 脱敏后预览。没有新消息时不额外唤醒模型。用户需要时再进入「寻迹」看历史记录。

**首版投入估计**　按一位熟悉现有项目的工程师、仅本机 Node/pnpm、复用现有桌面入口估算，先用 1–2 人日做只读卡片和推荐，再用 2–4 人日接入受控执行和失败回填，另留 1–2 人日验证权限、过期与异常，共约 **4–8 人日**。若宿主执行能力需要单独适配，先交付只读版再重估。未计入自动修复、跨语言、回滚、数据库或合并功能。

## 5. 为什么第一版不需要复杂选测或自动合并

**选测有价值，但命中不代表覆盖。** 对当前寻迹的 7 个 TypeScript 单测文件做相对导入扫描，18 个服务端源文件有 17 个被直接导入，16 个 UI 源文件只有 1 个被直接导入。该统计包含类型引用，未计算动态加载和浏览器交互测试。以 `dsh-web.ts` 为例，直接匹配 1 个单测文件，传递依赖会扩到 5 个。改 `app.tsx` 时应追加界面验证建议。

本机从 `traceway/` 运行 `node --import tsx --test tests/desktop.test.ts`，2 项通过，约 2.3 秒。运行全部 7 个测试文件，54 项通过，约 6.6 秒。两组各计时一次，专项已包含在全量中。对当前规模的寻迹，**改动后默认推荐全量单测即可**。专项适合快速定位，暂不投入复杂选测引擎。不要把带写入的 `format` 当作只读检查，或把整套浏览器联调放到每轮执行。

**Worktree 有明确前提。** 检查时，`traceway/` 的 Git 根目录是上一级 `D:\study\AI`，当前 `HEAD` 和索引中的寻迹文件数均为 0。从该提交直接建工作树会缺少寻迹源码。工具应先检查目标代码是否已在选定基线中，并分别列出未提交、未跟踪的内容。保留当前目录，交由用户决定版本化范围，绝不自动把整个目录加入 Git。

DSH 的[变更请求与工作树](https://raw.githubusercontent.com/deepseek-ai/deepseek-harness/master/packages/experimental/forge-bundle/README.zh.md)为可选实验能力。[进入与退出工具](https://raw.githubusercontent.com/deepseek-ai/deepseek-harness/master/packages/experimental/tool-worktree/README.zh.md)负责切换检出目录。多路合并可参考 [Lens 源码](../packages/dsh-plugin/src/git-team.ts)。寻迹当前以同一个项目根目录派发多个角色，[模型工具](src/server/tools.ts)还通过会话目录匹配项目，启用工作树前要补上仓库、检出目录、任务和角色的显式关联。未经验证不自动提交、合并、推送或清理分支。

## 6. 决定是否继续投入

先在 10–20 轮真实改码任务里试用，人工记录推荐是否正确、运行耗时、发现了哪些此前遗漏的错误。下面是建议的试用标准，尚未取得这些业务指标。

| 看什么 | 继续投入的条件 |
| --- | --- |
| 是否省操作 | 目标目录正确，常见检查能在聊天中一次点击完成。若超过两成推荐需要手改，先修正项目识别 |
| 结果是否可信 | 只读和恢复原状不重复跑。失败、零用例、超时和过期结果不显示为完整通过。全量检查能发现专项漏测时应调整推荐 |
| 是否适合自动化 | 同一项目多次稳定使用同一检查后，允许按项目选择自动运行。只接受已核实的执行范围，脚本改变时重新确认 |
| 是否值得继续开发其他方向 | 反复手写相同模块再做模板，反复遇到接口字段错配再做契约检查，多任务确实互相干扰再做隔离。用实际问题频次调整顺序 |

其他可复用能力包括 [DSH 项目指令](https://raw.githubusercontent.com/deepseek-ai/deepseek-harness/master/packages/context/agent-instructions/README.zh.md)、[寻迹项目进展](src/server/briefing.ts)、[Lens 的 OpenAPI 解析器](../packages/analyzer/src/adapters/openapi.ts)、[OpenAPI TypeScript 客户端生成器](https://openapi-generator.tech/docs/generators/typescript-fetch/)及 [Prisma Client 生成流程](https://www.prisma.io/docs/orm/prisma-client/setup-and-configuration/generating-prisma-client)。如开展联调功能，目标校验与重定向限制参考 [OWASP 服务端请求防护指南](https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html)。
