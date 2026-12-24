<p align="center">
  <img src="dashboard/assets/jobtrail.svg" width="64" height="64" alt="">
</p>

<h1 align="center">JobTrail 求职助手</h1>

<p align="center">
  用中文让 AI 助手找岗位、跟进 HR，在本地看板上管理投递和面试。
</p>

<p align="center">
  <strong>前程无忧</strong>　·　<strong>BOSS 直聘</strong>　·　<strong>猎聘</strong>　·　<strong>智联招聘</strong>
</p>

<p align="center">
  <a href="#快速开始">快速开始</a> ·
  <a href="#界面预览">界面预览</a> ·
  <a href="#常用指令">常用指令</a> ·
  <a href="#定时任务与授权">定时任务与授权</a> ·
  <a href="#常见问题">常见问题</a> ·
  <a href="#开发与打包">开发与打包</a>
</p>

![JobTrail 今日看板，按平台展示岗位筛选、简历投递和当天的面试安排](docs/images/dashboard.png)

<p align="center"><sub>「今天」页面 · 示例数据 · 点击看板中的平台或数字，可查看对应的岗位明细。</sub></p>

## 界面预览

以下截图均来自独立演示数据库，简历、公司、对话、投递结果和面试均为虚构示例。

<details>
<summary><strong>找岗位与投递沟通</strong> · 筛选推荐、查看 HR 来信</summary>

**找岗位**　按匹配结果、平台、城市和日期查看新机会。

![岗位筛选及匹配结果](docs/images/jobs.png)

**投递与沟通**　查看来信、历史对话及处理进度。

![跨平台 HR 来信与沟通记录](docs/images/progress.png)

</details>

<details>
<summary><strong>面试与求职复盘</strong> · 面试安排、投递趋势和阶段转化</summary>

**面试**　管理面试时间、轮次、结果和 Offer。

![面试安排与进展时间线](docs/images/interviews.png)

**复盘**　查看各平台的投递、面试和转化数据。

![求职复盘及投递趋势](docs/images/review.png)

</details>

<details>
<summary><strong>自动求职</strong> · 定时任务、计划预览和运行日志</summary>

**计划设置**　选择半自动或全自动，设置平台、执行时间与频率。

![自动求职计划设置](docs/images/automation.png)

**最近运行**　展开任务查看本轮匹配、处理步骤和平台结果。

![自动求职历史运行日志](docs/images/automation-logs.png)

</details>

<details>
<summary><strong>简历与偏好</strong> · 可随时修改的本地求职资料</summary>

**简历**　在线修改文本、排版并导出 PDF。

![本地简历编辑器](docs/images/resume.png)

**偏好**　统一预览薪酬、作息、公司条件及跟进规则。

![求职偏好预览](docs/images/preferences.png)

</details>

## 快速开始

准备一台 Windows 电脑，首次安装需要联网。可以使用 WorkBuddy 等支持读取本地 `SKILL.md` 和运行终端命令的 AI 助手。对话中由当前助手分析简历、匹配岗位、起草消息。

**只看本地记录**　双击 **打开投递看板.cmd** 即可。看板会自动准备本地依赖，无需启动 AI 助手或登录招聘平台。

### 1. 初始化环境

将 `JobTrail.zip` 完整解压到可写目录，双击 **一键初始化.cmd**。使用源码时，在项目根目录运行同名文件。

脚本会检查 Node.js、npm、SQLite、看板依赖和 ego lite，按需安装缺失的组件。请留意 Windows 安装提示，并在 ego lite 中完成首次引导。

### 2. 让助手检查环境和登录状态

在 AI 助手里打开 **JobTrail** 文件夹，选包含两个 `.cmd` 文件的那一层。第一次可以直接发这句话。

> 请读取当前目录的 `.agents/skills/jobtrail/SKILL.md`，用 JobTrail 检查求职环境和平台登录状态。先不投递，也不发消息。

助手会检查四个招聘平台。按提示在 ego lite 中登录你要用的平台，完成扫码或验证。希望助手在其他项目里也能识别 JobTrail，可参考下方的 [WorkBuddy 和其他助手配置](#在其他项目中使用)。

### 3. 导入简历，试搜一次

上传简历文件，或指定一个已登录的平台读取在线简历。核对预览并确认保存后，告诉助手工作地点、岗位方向和期望月薪。薪资还没想好时可以填「待定」。

> 用我在 BOSS 直聘上的简历。在广州和深圳找 AI 应用开发，月薪 12K 起，双休优先。以后搜 BOSS 直聘和猎聘。今天只看岗位，列出匹配理由和原文链接。

新档案默认在前程无忧搜岗。想按距离筛选，可以在看板地图上标记住所，再告诉助手可接受的距离。

## 常用指令

| 想做什么 | 可以直接对助手说 |
| --- | --- |
| 筛选岗位 | 只看深圳 15K 以上的岗位，跳过已经投过或聊过的。 |
| 试算条件 | 如果把月薪下限调到 15K，现有岗位还剩多少？先别改偏好。 |
| 选择投递 | 这次只投刚才列表里的第 2 和第 5 个岗位。 |
| 查看回复 | 同步 HR 新消息和面试安排，先只查进展。 |
| 跟进沟通 | 找出超过 3 天没回复的 HR，结合上次对话写跟进草稿。 |
| 编辑简历 | 在网页上打开我的简历，我想调整排版并导出 PDF。 |
| 复盘求职 | 按平台比较已发简历数、回复率和面试邀约数。 |

说「打开求职看板」，可以从 **今天** 的待办进入岗位详情，在 **投递与沟通** 回看聊天，在 **面试** 更新每轮结果，再到 **复盘** 比较各平台的投递效果。

## 定时任务与授权

**开启前先检查**　看板定时任务通过指定的命令行工具运行，使用该工具的账号额度。开启前请核对[后台运行条件](.agents/skills/jobtrail/references/schedule.md#后台运行条件)。更换聊天助手不会切换后台执行工具。手动使用 Skill 或查看本地记录无需配置它。

打开本地看板的 **自动求职 → 计划设置**，选择模式、平台和定时任务。在「计划预览」核对时间和发送范围，窄屏可点「预览与保存」直达。预览显示每天计划检查的次数，实际运行会受平台状态和访问限制影响。计划默认关闭。「仅保存」留作草稿，「保存并开启」才会运行。也可以在对话里让 JobTrail 修改、查看或暂停同一份计划。

1. **只看机会** 自动筛选岗位、同步进展，不发送消息或简历。
2. **半自动** 在「今天」逐条查看目标、理由和文案。确认后重新检查，账号、对象或来信变化时跳过。
3. **全自动** 按已保存的简历和偏好投递、回复和跟进。可单独关掉不需要的动作。BOSS 首次开聊需额外勾选，和正式申请共用每日上限。

| 任务 | 初始时间 | 可选功能 |
| --- | --- | --- |
| 找岗位 | 周一至周五 09:00、14:00，可增删时间 | 按最新偏好找新机会，可开启自动投递并调整跨平台每日上限 |
| 查进展 | 每天 09:00–21:00，每 60 分钟一次 | 同步投递和来信，可分别选择登记面试、自动回复和主动跟进 |

**操作间隔**　在「自动求职 → 操作间隔」修改秒数，点「保存间隔」。手动调用 Skill 与自动求职共用，未开启计划也能设置。默认同平台页面 6 秒（可设 2–120 秒）、切换平台 2 秒（1–60 秒）、同平台发送 30 秒（10–600 秒）。每次在基础间隔上随机增加 0–2 秒。随机加时上限可设为 0–10 秒，填 0 关闭。看板会预览三个范围。也可以对助手说「把同平台页面间隔调成 5 秒，最多随机加 1 秒」。保存后下次操作生效，原计划、授权和用量不变。

**访问保护**　在「自动求职」可调整允许访问的时段，默认 08:00–22:00，含结束分钟。在「操作间隔」下查看各平台的访问限制与今日用量。默认每天 13 个计划时段，同一时间的任务合并，同一平台计划轮次至少相隔 15 分钟。每轮最多 16 次页面操作和 3 次发送尝试，每天每平台最多 32 轮。手动与自动每天每平台合计最多 120 次页面操作和 20 次发送尝试。页面操作包含打开详情、切换会话和提交，浏览器自动加载的资源不计入。

登录过期、验证码或平台限流会暂停该平台。完成处理后在看板恢复，限流至少等 2 小时，平台要求更长时按其要求。网络错误会退避补查。修改计划或重启不会清空用量。上述数值为本地计划的保护设置，平台自身规则仍适用。[查看执行细节](.agents/skills/jobtrail/references/schedule.md#访问保护)

> 每个工作日上午 9 点，查 BOSS 直聘的新回复和面试，列出可以跟进的会话，再找新岗位。只汇报。

**发送默认关闭。** 启用时勾选的发送动作仅授权给该计划和所选账号，原有更严格的投递限制仍生效。换号后请先核对并重新保存。暂停后停止后续发送，已提交的操作仍需核实。计划外的独立授权单独管理。

| 授权类型 | 允许的操作 | 执行条件 |
| --- | --- | --- |
| 持续代投 | 通过正式申请入口提交简历 | 岗位符合偏好和授权范围，并遵守设置的每日上限 |
| 自动回复 | 回复 HR 的最新来信 | 来信尚未处理，回复所需的信息已确认 |
| 主动跟进 | 向未回复的 HR 发送跟进消息 | 默认至少间隔 3 天，每个会话最多跟进 2 次 |

未授权首次开聊时，需要先打招呼的岗位留给你处理。遇到面试时间、薪资承诺等需要你决定的事项，助手会列出来供你确认。

独立后台进程按本机时间运行。可以关闭网页和看板服务，请保持电脑唤醒。Windows 可选择登录后自动恢复，未勾选时重启电脑后重新打开一次看板。

进展检查会先尝试比较平台列表，有变化、证据不足或需要定期完整核对时才进入深入处理。近期匹配可复用 24 小时，提交前仍核实岗位页。临时失败会按平台补查，登录失效或需要验证时在「今天」提示。[查看架构与工作流程](.agents/skills/jobtrail/references/architecture.md)

**运行日志**　在「今天」看当前步骤，点「查看日志与计划」，在「最近运行」展开对应任务即可查看当时的日志、平台结果与用量。运行中的任务默认展开，回看历史时保持当前选择。运行中约每秒读取一次本地新增记录，可按平台、AI 判断、操作或异常筛选。暂停刷新不影响任务运行。最近 10 轮各保留最多 200 条。AI 摘要显示工作步骤、匹配统计和跳过原因，日志不保存原始模型输出、简历或聊天正文。

每轮结果保存在本机 SQLite，「今天」显示异常，恢复后自动消除。恢复备份时计划自动暂停。若已在 AI 助手里单独设置相同的定时任务，请只保留一处运行。

- **修改时间**　「把工作日的求职计划改到上午 10 点。」
- **暂停计划**　「暂停这个求职计划。」
- **撤销授权**　「关闭 BOSS 直聘当前账号的自动回复，保留查进展的计划。」

## 数据与备份

Windows 默认将档案保存在 `%LOCALAPPDATA%\JobTrail`。同一 Windows 用户下的多份 JobTrail 共用这份档案。

| 位置 | 内容 |
| --- | --- |
| `jobs.sqlite` | 求职偏好、简历版本、岗位、投递、沟通、面试和授权记录 |
| `resumes\` | 已归档的简历原件 |
| `backups\` | 数据库快照和备份时引用的简历附件 |

换机前可以说「备份本地求职数据」。恢复时先让助手列出可用备份，再确认要恢复的时间点。备份包含个人资料和发送授权，请妥善保管。

> [!IMPORTANT]
> 本地看板生成的 `dashboard/index.html` 快照可能包含账号、岗位和沟通记录。分享项目时请使用打包脚本生成的 `dist/JobTrail.zip`。直接压缩整个工作目录会把 Git 忽略的文件也打进去。

## 常见问题

<details>
<summary><strong>初始化中断，或者找不到 Node.js、ego-browser，怎么办？</strong></summary>

再次双击 **一键初始化.cmd**，脚本会重新检查依赖。也可以在项目根目录打开 PowerShell，只检查环境。

```powershell
.\一键初始化.cmd -CheckOnly
```

- 缺少 WinGet 时，手动安装带 npm 的 [Node.js](https://nodejs.org/) 22.13 或更高版本。
- 找不到浏览器命令时，打开 [ego lite](https://lite.ego.app/) 完成首次引导，重启 AI 助手或终端后再检查。

</details>

<details>
<summary><strong>看板刷新后，为什么没看到刚收到的 HR 消息？</strong></summary>

刷新会重新读取本地记录。对助手说「帮我查进展，只查回复」，即可从招聘平台同步消息。若登录已过期，按提示在 ego lite 中重新登录。

</details>

<details>
<summary><strong>在看板里修改简历，会同步到招聘网站吗？</strong></summary>

看板保存的是本地简历版本。招聘网站上的在线简历需要另行更新。要使用新版附件投递，请先导出 PDF，再让助手核对并归档。

</details>

## 在其他项目中使用

如果希望助手自动发现技能，从**发布包**中复制整个 `.agents/skills/jobtrail/` 文件夹。发布包已把看板放进技能目录，源码仓库的看板则在项目根目录。

| 使用方式 | 复制后在目标项目中的位置 |
| --- | --- |
| [WorkBuddy 项目级技能](https://www.codebuddy.cn/docs/workbuddy/From-Beginner-to-Expert-Guide/Function-Description/Project) | `.codebuddy/skills/jobtrail/SKILL.md` |
| 支持 `.agents/skills/` 的助手 | `.agents/skills/jobtrail/SKILL.md` |
| 使用其他技能目录的助手 | 按该助手的约定放置整个 `jobtrail/`，保留其中的 `scripts/`、`references/` 和 `dashboard/` |

进入复制后的 `jobtrail` 目录，在 PowerShell 中运行初始化脚本。

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\setup.ps1
```

在助手里打开目标项目，说「用 JobTrail 检查求职环境」。如果没有自动识别，直接告诉助手上表中的 `SKILL.md` 路径。只支持在线聊天、无法运行本机命令的客户端不能直接操作本地数据库和浏览器。

## 开发与打包

<details>
<summary><strong>从 Git 工作区安装依赖、运行测试并生成发布包</strong></summary>

在源码根目录执行以下命令。需要 Git、PowerShell 和带 npm 的 Node.js 22.13 或更高版本。

```powershell
npm.cmd ci --prefix dashboard
npm.cmd test --prefix dashboard
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\package.ps1
```

产物位于 `dist/JobTrail.zip`。源码中的 `dashboard/` 位于项目根目录，打包时会移入 Skill 目录。发布脚本只收录运行所需的源码、静态资源、说明文档和安装入口，排除本地数据库、简历、看板快照及 `node_modules`。

要体验带有截图中示例数据的看板，可在源码安装看板依赖后运行以下命令，打开终端显示的本地网址。它每次创建独立的临时演示数据库，演示模式禁止启动后台执行。

```powershell
node --disable-warning=ExperimentalWarning scripts/demo.mjs
```

测试求职命令时，可通过 `--data-dir` 指向独立的测试目录。

```powershell
node .agents/skills/jobtrail/scripts/jobs.mjs doctor --local --data-dir .\.jobtrail\demo
```

</details>

[Skill 说明](.agents/skills/jobtrail/SKILL.md) · [命令参考](.agents/skills/jobtrail/references/commands.md) · [平台操作](.agents/skills/jobtrail/references/browser.md) · [定时任务](.agents/skills/jobtrail/references/schedule.md)
