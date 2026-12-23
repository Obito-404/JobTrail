<p align="center">
  <img src="dashboard/assets/jobtrail.svg" width="64" height="64" alt="">
</p>

<h1 align="center">JobTrail 求职助手</h1>

<p align="center">
  在 Codex 里用中文筛选岗位、跟进 HR，在本地看板上管理投递和面试。
</p>

<p align="center">
  <strong>前程无忧</strong>　·　<strong>BOSS 直聘</strong>　·　<strong>猎聘</strong>　·　<strong>智联招聘</strong>
</p>

<p align="center">
  <a href="#快速开始">快速开始</a> ·
  <a href="#常用指令">常用指令</a> ·
  <a href="#定时任务与授权">定时任务与授权</a> ·
  <a href="#常见问题">常见问题</a> ·
  <a href="#开发与打包">开发与打包</a>
</p>

![JobTrail 今日看板，按平台展示岗位筛选、简历投递和当天的面试安排](docs/images/dashboard.png)

<p align="center"><sub>「今天」页面 · 示例数据 · 点击看板中的平台或数字，可查看对应的岗位明细。</sub></p>

## 快速开始

准备一台 Windows 电脑和可用的 Codex 桌面应用。首次安装需要联网。

### 1. 初始化环境

将 `JobTrail.zip` 完整解压到可写目录，双击 **一键初始化.cmd**。使用源码时，在项目根目录运行同名文件。

脚本会检查 Node.js、npm、SQLite、看板依赖和 ego lite，按需安装缺失的组件。请留意 Windows 安装提示，并在 ego lite 中完成首次引导。

### 2. 登录招聘平台

用 Codex 打开包含两个 `.cmd` 文件的 **JobTrail** 文件夹，在对话框输入 `$jobtrail`。助手会检查四个平台的登录状态。按提示在 ego lite 中登录你要使用的平台，完成扫码或验证。

### 3. 导入简历，试搜一次

上传简历文件，或指定一个已登录的平台读取在线简历。核对预览并确认保存后，告诉助手工作地点、岗位方向和期望月薪。薪资还没想好时可以填「待定」。

> 用我在 BOSS 直聘上的简历。在广州和深圳找 AI 应用开发，月薪 12K 起，双休优先。以后搜 BOSS 直聘和猎聘。今天只看岗位，列出匹配理由和原文链接。

新档案默认在前程无忧搜岗。想按距离筛选，可以在看板地图上标记住所，再告诉助手可接受的距离。

**只想看本地记录？** 双击 **打开投递看板.cmd** 即可。看板会自动准备本地依赖，无需登录招聘平台。

## 常用指令

| 想做什么 | 可以直接对 Codex 说 |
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

在支持本地自动化的 Codex 中，告诉助手执行时间、平台和任务。计划默认关闭，创建后可在 Codex 中核对启用状态和执行时间。

> 每个工作日上午 9 点，查 BOSS 直聘的新回复和面试，列出可以跟进的会话，再找新岗位。只汇报。

**定时任务默认只汇报。** 若要自动发送，需要在计划中指定发送动作，并为相应平台账号开启对应的持续授权。

| 授权类型 | 允许的操作 | 执行条件 |
| --- | --- | --- |
| 持续代投 | 通过正式申请入口提交简历 | 岗位符合偏好和授权范围，并遵守设置的每日上限 |
| 自动回复 | 回复 HR 的最新来信 | 来信尚未处理，回复所需的信息已确认 |
| 主动跟进 | 向未回复的 HR 发送跟进消息 | 默认至少间隔 3 天，每个会话最多跟进 2 次 |

需要先开聊的岗位会列入定时任务的待办。遇到面试时间、薪资承诺等需要你决定的事项，助手会列出来供你确认。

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
- 找不到浏览器命令时，打开 [ego lite](https://lite.ego.app/) 完成首次引导，重启 Codex 后再检查。

</details>

<details>
<summary><strong>看板刷新后，为什么没看到刚收到的 HR 消息？</strong></summary>

刷新会重新读取本地记录。对助手说「帮我查进展，只查回复」，即可从招聘平台同步消息。若登录已过期，按提示在 ego lite 中重新登录。

</details>

<details>
<summary><strong>在看板里修改简历，会同步到招聘网站吗？</strong></summary>

看板保存的是本地简历版本。招聘网站上的在线简历需要另行更新。要使用新版附件投递，请先导出 PDF，再让助手核对并归档。

</details>

<details>
<summary><strong>能把求职助手放到另一个 Codex 项目里吗？</strong></summary>

可以。将**发布包**里的 `.agents/skills/jobtrail/` 整个复制到目标项目的 `.agents/skills/` 下。进入复制后的 `jobtrail` 目录，在 PowerShell 中运行初始化脚本。

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\setup.ps1
```

</details>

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

测试求职命令时，可通过 `--data-dir` 指向独立的测试目录。

```powershell
node .agents/skills/jobtrail/scripts/jobs.mjs doctor --local --data-dir .\.jobtrail\demo
```

</details>

[Skill 说明](.agents/skills/jobtrail/SKILL.md) · [命令参考](.agents/skills/jobtrail/references/commands.md) · [平台操作](.agents/skills/jobtrail/references/browser.md) · [定时任务](.agents/skills/jobtrail/references/schedule.md)
