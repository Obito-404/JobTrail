# JobTrail 执行架构

看板与 Skill 共用本机 SQLite、偏好和岗位判断规则。机会池的「可投递」表示岗位符合当前条件。实际外发还要看本次指令、账号授权和页面状态。默认不启用计划、外发或系统登录启动。

```mermaid
flowchart TD
    A[用户对话] -->|明确指定目标与动作| B[本轮授权 selected]
    A -->|主动找岗| C[读取手动搜岗偏好]
    C -->|只筛选或直投暂停| D[列出候选及原因]
    C -->|授权账号普通直投| M[严格校验 standing]
    F[看板计划] -->|到点或单条确认| G[核对运行 ID 与范围]
    G -->|只看机会| D
    G -->|半自动采集| H[待用户逐条确认]
    G -->|本轮允许发送| M
    K[独立宿主任务] -->|send 与账号持续授权均有效| M
    B --> N{核对对象、条件、历史和额度}
    M --> N
    N -->|不满足| D
    N -->|允许| O[reserve 登记动作]
    O -->|本次可执行| P[clickReserved 复查并执行一次]
    P --> Q[finish 记录回执或待核实]
    Q --> R[(SQLite)]
    R --> S[看板与 Skill 查询]
```

本轮指令优先于[手动搜岗偏好](application.md#手动搜岗后的投递方式)。[看板计划与独立宿主任务](schedule.md)各自核对授权。单条确认只允许指定动作与原文，也要走严格校验。

## 共享读写和刷新

- `profile.mjs` 通过 `profileFields` 和 `editProfile` 统一偏好、直投方式与简历版本的核验和提交。字段版本只比较实际改动的项目，直投还会核对已保存条件和账号。简历按原 ID 校验，历史版本保留。看板仅额外处理排版、附件路径限制和展示字段。
- `lifecycle.mjs` 的 `jobSources` 关联本地岗位和会话，`insights.mjs` 的 `readOverview` 同时供命令行统计和看板快照使用。能关联已保存岗位的聊天计入跟踪，只有沟通记录的岗位仍需确认简历是否发出。
- `core.mjs` 在首次写入时安装 SQLite 触发器。业务表写入和 `data_revision` 同事务提交。恢复备份也生成新版本。工作进程心跳、调度状态、流量计数和运行日志由专用接口读取，不反复触发整页更新。
- 连接本机服务的看板使用 `GET /api/dashboard?since=<dataRevision>&day=<北京时间日期>`，服务端在同一个读事务内检查版本和生成快照。版本和日期都未变时返回 204。到达快照中的 `refreshAt` 时，看板主动获取完整快照，重新判断跟进和自动归档。页面隐藏时停止轮询，恢复可见时立即检查。已有草稿保留，确认保存时仍须通过原版本校验。

## 代码分工

| 目录或文件 | 职责 |
|---|---|
| `dashboard/` | Vue 视图与受同源限制的本机接口。启用后唤起工作进程，定期检查其状态。 |
| `scripts/jobs.mjs` | Skill 命令行入口，校验参数及本轮操作范围。 |
| `scripts/profile.mjs` | 统一读取偏好、已授权账号和手动直投暂停原因，供看板、命令行和执行时使用。 |
| `scripts/search-observations.mjs` | 按账号和岗位读取最新有效结论。重复搜岗时保留仍需核实的条件，按当前偏好判断能否投递。 |
| `scripts/listings.mjs`、`review-reasons.mjs`、`lifecycle.mjs` | `currentApplicationCheck` 为机会池和手动直投判断岗位详情、简历匹配、最新评估及缺项。`buildLifecycle` 为看板和命令行生成相同的机会分组。 |
| `scripts/scheduler/plan.mjs`、`clock.mjs` | 校验配置、绑定当前账号、按本机时区计算执行时间。 |
| `scripts/access/intervals.mjs`、`browser.mjs` | 共用的秒数配置、下一次允许操作的时间、浏览器导航、发送前等待与限制识别。 |
| `scripts/scheduler/limits.mjs` | 在 SQLite 事务中核对并更新访问计数和平台暂停状态。额外检查定时任务的访问窗口与每轮额度。 |
| `scripts/scheduler/activity.mjs`、`dashboard/activity.js` | 将平台事件和受限的 AI 步骤转换为固定文案。前端按运行 ID 和序号增量读取。 |
| `scripts/setup.mjs`、`scripts/os/` | Windows 和 macOS 共用的环境初始化、工具定位、数据目录和登录启动设置。 |
| `scripts/scheduler/worker.mjs`、`launcher.mjs` | 进程互斥、心跳、暂停退出和可选的系统登录恢复。 |
| `scripts/scheduler/queue.mjs`、`runner.mjs` | 领取、合并、限时、汇总和重试。 |
| `scripts/scheduler/authorization.mjs`、`scripts/actions.mjs` | 核对运行授权和用户设置的额度，登记、去重并在点击前复查动作，记录实际结果。 |
| `scripts/platforms/` | 四个平台的页面特征、统一读取接口和增量检查。 |
| `scripts/workflows/` | 采集、增量比较、待确认建议和历史效果排序。 |
| `scripts/store.mjs`、`core.mjs` | 原有 SQLite 表、事务和跨模块公共接口。 |

## 平台操作接口

在 ego-browser 的已核对账号页面使用 Skill 的绝对文件 URL 导入 `scripts/platforms/index.mjs`。手动和看板任务的页面跳转、详情、切换会话和外发必须先遵守[访问保护](schedule.md#访问保护)。调用 `adapter(platform)` 得到登录检查 `login(page)`、列表 `listings(page)`、详情 `detail(page,row)`、可见会话摘要 `conversations(page)` 和操作控件 `controls(page)`。BOSS 提供 `interviews(page)`。其他平台根据已确认的聊天和邀请补录面试。页面特征无法识别时回到 [平台操作](browser.md) 核实，不把空结果当作成功。

用 `scripts/core.mjs` 的 `openStore(DatabaseSync,实际数据目录,true)` 打开数据库，用完及时关闭。以下函数从 `scripts/workflows/browser.mjs` 导入。

- `collectCandidates(page,db,{platform,account,roundId,batchId,checkpoint,runId,selectionLimit})` 采集当前搜索页并初筛。传 `search-start` 返回的轮次和批次编号，临时条件在创建时绑定，程序自动累计统计并保存进度。智联分栏页需逐条选择，核对右侧详情和左侧的公司、标题与链接。每次切换自动计入访问次数。手动默认处理当前页，看板默认最多切换 4 次。`selectionLimit:0` 只读当前选中项和已有链接。检查 `warning`、`unrecognized`，尚未核实的部分记为待办。
- 按 `detailIds` 调用 `collectCandidateDetail(page,db,{platform,account,id,runId})`。BOSS 列表若使用特殊字体，薪资以详情页可核实的数值为准。AI 负责条件语义、项目匹配和拟写回复。
- `compareApplications(page,db,{platform,account,runId})` 只核对当前投递记录页。结果中 `filter` 是当前筛选，`observed` 是页内条数，`total` 是网站提供的累计数。`rows[].local` 依次区分已记录、待核实、未记录。每次翻页都重新读取，不能将累计数与可见行数的差额补成记录。合并前逐条复核 `proposed` 的公司、岗位、日期和成功凭据。遇到未知页面或不完整数据，保留缺口。

- 原生消息编号可核对的已授权回复优先用 `sendReply(page,db,input,{editor,runId,manual})`。传入原会话已核实的唯一编辑器 CSS 选择器和原 `reserve` 参数，自动保存、预占、填入并点击一次。已有不同文案时停止。返回 pending 后核对原会话并用返回的 `id` 和 `actionUid` 调用 `finish` 保存回执。缺原生编号的手动现场核对按下方分步流程执行。

按[发送前核对](application.md#发送前核对)执行 `reserve → clickReserved → finish`。程序在事务内复查授权、账号、目标、条件和额度，写入尝试时间再点击。仅手动单次明确授权且无运行 ID 时，`workflows/selected.mjs` 接收[现场核对](application.md#手动现场核对)依据。定时任务的环境运行 ID 与显式 ID 必须一致。同步回执与动作回执分别核对，结果不明不重发。

`search-start` 和 `reserve` 接受调用方生成的唯一 `requestId`。在一次 SQLite 写事务中，`operation_requests` 保存命令名、请求编号、排序后的参数摘要和原轮次或动作的唯一标识。重试时读原记录，参数冲突拒绝复用。未传请求编号的旧调用继续按岗位、会话和消息标识去重，不能保证重复创建搜岗任务或重试已失败登记时复用原结果。

每次新登记生成独立 `actionUid`，点击和回执同时校验 `id` 与 `actionUid`。点击前在事务内比对原记录并写入尝试时间，浏览器超时保留待核实。恢复备份时保留本机最大动作编号，恢复出的待核实记录只允许查证。备份缺少本机外发记录时暂停所有外发。

## 调度与恢复

- 本机 SQLite 表 `automation_events` 保留最近 10 轮、每轮最多 200 条日志。业务事件随对应事务提交。受同源和请求头检查保护的 `GET /api/profile/automation/activity` 接受 `run` 和 `after`。运行时看板约每秒读取新增事件，切换到后台标签页后暂停读取。日志接口不调用模型或招聘平台。模型输出、命令、聊天与简历正文不进入日志。

- `accessIntervals` 单独保存操作间隔和版本。每次申请操作都从当前库读取，按 `automationTraffic` 中同平台、跨平台和发送时钟计算剩余秒数。每次放行时生成一个随机数，随时间戳一起持久化。按当前加时上限换算成毫秒，重复检查或其他进程沿用同一个值。等待期间释放数据库锁，结束后再核实。发送登记与实际点击分别计时。保存间隔不会唤起后台、授予权限或修改原计划。
- SQLite 的 `automationPlan` 保存计划和版本，`automationState` 保存时段、按平台合并的待执行项、列表指纹、异常与最近 50 轮运行。看板展示最近 10 轮。消息原文保存在本地会话表，增量比较只留摘要指纹。
- 同时到点的同范围任务合并。已确认的单条动作优先，再处理进展、搜岗。一次只领取一轮。长任务结束后合并最近 45 分钟内错过的同日时段。临时失败分别在 15、30 分钟后补查，连续三次失败至少冷却 2 小时。每个平台独立记录 `automationTraffic` 中的访问次数、最近操作和暂停原因。登录、验证、限流需用户恢复。计划保存和后台重启均保留计数。详见[访问保护](schedule.md#访问保护)。发送结果待核实的动作不重发。
- 纯进展轮次先看本地待办和可见平台列表。只有此前成功建立基线、账号与计划一致、没有新消息或到期任务且摘要未变化时，才省去该平台的模型调用。每隔最多 2 小时重新核对一次。未覆盖的页面需要完整处理。
- `listings.mjs` 用 `contentBasis` 核对新保存的中高匹配，覆盖岗位事实、方向和文字要求，另核对简历版本。`screen` 每次按当前硬条件筛选。`reuseBasis` 保留原有的完整条件校验，兼容旧记录、低匹配和待核实。跳过详情访问时要求分析和详情均在 24 小时内，改硬条件后还要列表与详情均通过。对同平台同账号、已核实结果至少 5 条的方向，历史回复及面试可影响候选查看顺序，不放宽条件，不删掉其他方向。
- `automationReviews` 保存半自动建议。确认仅对一条目标、一次动作和原文有效。改变计划或恢复备份清除旧建议。暂停会撤销本轮权限，已提交的操作需按实际结果核实。
- 如需新增平台，先在 `platforms.mjs` 定义域名和登录证据，再增加站点选择器、链接校验、详情提取、浏览器样例与回归测试。没有可靠页面证据时保留人工核实。
