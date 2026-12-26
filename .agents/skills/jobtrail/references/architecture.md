# JobTrail 执行架构

看板与 Skill 共用本机数据目录、求职规则和 SQLite。用户配置与定时执行分离。默认不开启计划、外发或系统登录启动。

```mermaid
flowchart TD
    A[Vue 看板] --> B[计划与单条确认]
    C[Skill 对话] --> B
    B --> S[(SQLite)]
    S --> D[独立工作进程]
    D --> Q[到点任务与补查队列]
    Q --> P[平台适配器]
    P --> F{有变化或需深入核对}
    F -->|无需深入核对| R[保存同步回执]
    F -->|需要处理| M[Codex 读取 JobTrail]
    M --> W[岗位筛选、消息和面试处理]
    W -->|半自动| B
    W -->|允许外发| V[核对账号、额度和目标]
    V --> X[登记动作、执行、核实回执]
    X --> R
    R --> S
    S --> A
```

## 代码分工

| 目录或文件 | 职责 |
|---|---|
| `dashboard/` | Vue 视图与受同源限制的本机接口。启用后唤起工作进程，定期检查其状态。 |
| `scripts/jobs.mjs` | Skill 命令行入口，校验参数及本轮操作范围。 |
| `scripts/scheduler/plan.mjs`、`clock.mjs` | 校验配置、绑定当前账号、按本机时区计算执行时间。 |
| `scripts/access/intervals.mjs`、`browser.mjs` | 共用的秒数配置、下一次允许操作的时间、浏览器导航、发送前等待与限制识别。 |
| `scripts/scheduler/limits.mjs` | 在 SQLite 事务中核对并更新访问计数和平台暂停状态。额外检查定时任务的访问窗口与每轮额度。 |
| `scripts/scheduler/activity.mjs`、`dashboard/activity.js` | 将平台事件和受限的 AI 步骤转换为固定文案。前端按运行 ID 和序号增量读取。 |
| `scripts/setup.mjs`、`scripts/os/` | Windows 和 macOS 共用的环境初始化、工具定位、数据目录和登录启动设置。 |
| `scripts/scheduler/worker.mjs`、`launcher.mjs` | 进程互斥、心跳、暂停退出和可选的系统登录恢复。 |
| `scripts/scheduler/queue.mjs`、`runner.mjs` | 领取、合并、限时、汇总和重试。 |
| `scripts/scheduler/authorization.mjs`、`actions.mjs` | 本轮授权、每日上限、动作去重和实际结果。 |
| `scripts/platforms/` | 四个平台的页面特征、统一读取接口和增量检查。 |
| `scripts/workflows/` | 采集、增量比较、待确认建议和历史效果排序。 |
| `scripts/store.mjs`、`core.mjs` | 原有 SQLite 表、事务和跨模块公共接口。 |

## 平台操作接口

在 ego-browser 的已核对账号页面使用 Skill 的绝对文件 URL 导入 `scripts/platforms/index.mjs`。手动和看板任务的页面跳转、详情、切换会话和外发必须先遵守[访问保护](schedule.md#访问保护)。调用 `adapter(platform)` 得到登录检查 `login(page)`、列表 `listings(page)`、详情 `detail(page,row)`、可见会话摘要 `conversations(page)` 和操作控件 `controls(page)`。BOSS 提供 `interviews(page)`。其他平台根据已确认的聊天和邀请补录面试。页面特征无法识别时回到 [平台操作](browser.md) 核实，不把空结果当作成功。

用 `scripts/core.mjs` 的 `openStore(DatabaseSync,实际数据目录,true)` 打开数据库，用完及时关闭。以下函数从 `scripts/workflows/browser.mjs` 导入。

- `collectCandidates(page,db,{platform,account,roundId,runId,override,selectionLimit})` 采集当前搜索页并初筛。手动搜岗有临时条件时传同一份 `override`，看板任务省略。智联分栏页需逐条选择，核对右侧详情和左侧的公司、标题与链接。每次切换自动计入访问次数。手动默认处理当前页，看板默认最多切换 4 次。`selectionLimit:0` 只读当前选中项和已有链接。保留 `observed` 中的空编号，检查 `warning`、`unrecognized`，尚未核实的部分记为待办。
- 按 `detailIds` 调用 `collectCandidateDetail(page,db,{platform,account,id,runId})`。BOSS 列表若使用特殊字体，薪资以详情页可核实的数值为准。AI 负责条件语义、项目匹配和拟写回复。
- `compareApplications(page,db,{platform,account,runId})` 只核对当前投递记录页。结果中 `filter` 是当前筛选，`observed` 是页内条数，`total` 是网站提供的累计数。`rows[].local` 依次区分已记录、待核实、未记录。每次翻页都重新读取，不能将累计数与可见行数的差额补成记录。合并前逐条复核 `proposed` 的公司、岗位、日期和成功凭据。遇到未知页面或不完整数据，保留缺口。

手动与自动外发共用 `reserve → clickReserved → finish`，仅在本次 `proceed:true` 后执行一次。发送前在事务中复查账号、授权、条件和发送额度，写入尝试时间再点击。结果不明确时保留待核实，不能自动重发。同步回执与动作回执分别核对。

- 手动一次性 `selected` 且没有运行 ID 时，[现场核对](application.md#手动现场核对)由助手判断页面。`workflows/selected.mjs` 按 `manual` 复核控件、岗位、标题及最新气泡。猎聘岗位页「聊一聊」可能直接发出平台默认招呼，必须先登记开聊，占用发送额度。猎聘和 BOSS 的默认招呼均需用户明确授权，点击后只核实回执。
- 持续授权及所有调度任务（含半自动单条确认）只能走严格路径。已选原会话须有末条原生编号与方向，BOSS 首次开聊须有唯一可见招呼原文。无法核实时保留草稿。环境运行 ID 与显式 ID 必须一致。

## 调度与恢复

- 本机 SQLite 表 `automation_events` 保留最近 10 轮、每轮最多 200 条日志。业务事件随对应事务提交。受同源和请求头检查保护的 `GET /api/profile/automation/activity` 接受 `run` 和 `after`。运行时看板约每秒读取新增事件，切换到后台标签页后暂停读取。日志接口不调用模型或招聘平台。模型输出、命令、聊天与简历正文不进入日志。

- `accessIntervals` 单独保存操作间隔和版本。每次申请操作都从当前库读取，按 `automationTraffic` 中同平台、跨平台和发送时钟计算剩余秒数。每次放行时生成一个随机数，随时间戳一起持久化。按当前加时上限换算成毫秒，重复检查或其他进程沿用同一个值。等待期间释放数据库锁，结束后再核实。发送登记与实际点击分别计时。保存间隔不会唤起后台、授予权限或修改原计划。
- SQLite 的 `automationPlan` 保存计划和版本，`automationState` 保存时段、按平台合并的待执行项、列表指纹、异常与最近 50 轮运行。看板展示最近 10 轮。消息原文保存在本地会话表，增量比较只留摘要指纹。
- 同时到点的同范围任务合并。已确认的单条动作优先，再处理进展、搜岗。一次只领取一轮。长任务结束后合并最近 45 分钟内错过的同日时段。临时失败分别在 15、30 分钟后补查，连续三次失败至少冷却 2 小时。每个平台独立记录 `automationTraffic` 中的访问次数、最近操作和暂停原因。登录、验证、限流需用户恢复。计划保存和后台重启均保留计数。详见[访问保护](schedule.md#访问保护)。发送结果待核实的动作不重发。
- 纯进展轮次先看本地待办和可见平台列表。只有此前成功建立基线、账号与计划一致、没有新消息或到期任务且摘要未变化时，才省去该平台的模型调用。每隔最多 2 小时重新核对一次。未覆盖的页面需要完整处理。
- 岗位匹配最多复用 24 小时。简历、岗位内容、薪酬、条件或状态变化后重新分析。对同平台同账号、已核实结果至少 5 条的方向，历史回复及面试可影响候选查看顺序，不放宽条件，不删掉其他方向。
- `automationReviews` 保存半自动建议。确认仅对一条目标、一次动作和原文有效。改变计划或恢复备份清除旧建议。暂停会撤销本轮权限，已提交的操作需按实际结果核实。
- 如需新增平台，先在 `platforms.mjs` 定义域名和登录证据，再增加站点选择器、链接校验、详情提取、浏览器样例与回归测试。没有可靠页面证据时保留人工核实。
