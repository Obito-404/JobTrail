<p align="center">
  <img src="dashboard/assets/jobtrail.svg" width="64" height="64" alt="">
</p>

<h1 align="center">JobTrail 求职助手</h1>

<p align="center">
  用中文告诉 AI 你想找什么工作，在本地看板跟踪投递、HR 回复和面试。
</p>

<p align="center">
  <strong>前程无忧</strong>　·　<strong>BOSS 直聘</strong>　·　<strong>猎聘</strong>　·　<strong>智联招聘</strong>
</p>

<p align="center">
  <a href="#快速开始">快速开始</a> ·
  <a href="#界面预览">界面预览</a> ·
  <a href="#常用指令">常用指令</a> ·
  <a href="#项目架构">项目架构</a> ·
  <a href="#自动求职与授权">自动求职与授权</a> ·
  <a href="#数据与隐私">数据与隐私</a> ·
  <a href="#开发与贡献">开发与贡献</a> ·
  <a href="#许可">许可</a>
</p>

## 快速开始

首次安装需要联网。请使用能读取本地 `SKILL.md` 并执行命令的 AI 助手。Windows 已验证环境安装和本地看板，macOS（Apple 芯片或 Intel）待真机验证。

1. 解压 `jobtrail-skill.zip`，将整个 `jobtrail/` 放进助手的技能目录。使用完整版 `JobTrail.zip` 或源码时，直接在助手里打开项目根目录。
2. 对助手说 **「打开 JobTrail」**。缺少组件时，助手会先征得同意，再安装并复查。按提示完成 ego lite 首次引导和招聘平台登录。
3. 上传简历，或让助手从已登录的平台读取简历。核对预览后，告诉助手你的要求。

> 在深圳找 AI 应用开发，月薪 15K 起，双休优先。今天只看岗位，列出匹配理由和原文链接，先不投递。

**安装不会授权投递或发消息。** 只看本地记录时，无需安装 ego lite 或登录招聘平台。

<details>
<summary>技能放在哪？如何单独打开看板？</summary>

| 使用方式 | 安装位置或启动文件 |
| --- | --- |
| 支持 `.agents/skills/` 的助手 | `.agents/skills/jobtrail/SKILL.md` |
| [WorkBuddy 项目级技能](https://www.codebuddy.cn/docs/workbuddy/From-Beginner-to-Expert-Guide/Function-Description/Project) | `.codebuddy/skills/jobtrail/SKILL.md` |
| Windows 完整版 | 双击「打开投递看板.cmd」 |
| macOS 完整版 | 双击「打开投递看板.command」 |

助手未识别技能时，直接告诉它上表中的文件路径。源码的看板位于项目根目录，单独安装技能请用发布包。

</details>

## 界面预览

![今天的岗位筛选、投递和面试安排，使用虚构示例数据](docs/images/dashboard.png)

<details>
<summary>找岗位 · 投递与沟通</summary>

![岗位筛选及匹配结果](docs/images/jobs.png)
![跨平台 HR 来信与沟通记录](docs/images/progress.png)

</details>

<details>
<summary>面试 · 求职复盘</summary>

![面试安排与进展时间线](docs/images/interviews.png)
![求职复盘及投递趋势](docs/images/review.png)

</details>

<details>
<summary>自动求职 · 运行日志</summary>

![自动求职计划设置](docs/images/automation.png)
![自动求职历史运行日志](docs/images/automation-logs.png)

</details>

<details>
<summary>简历编辑 · 求职偏好</summary>

![本地简历编辑器](docs/images/resume.png)
![求职偏好预览](docs/images/preferences.png)

</details>

## 常用指令

| 想做什么 | 直接对助手说 |
| --- | --- |
| 试算条件 | 月薪下限调到 18K，还剩多少岗位？先别改偏好。 |
| 选择投递 | 这次只投刚才列表里的第 2 和第 5 个岗位。 |
| 查进展 | 同步 HR 来信和面试安排，先别回复。 |
| 跟进 | 找出超过 3 天没回复的会话，结合前文写跟进草稿。 |
| 改简历 | 打开简历编辑器，我想调整排版并导出 PDF。 |
| 复盘 | 按平台比较已发简历数、回复率和面试邀约数。 |

## 项目架构

对话和看板共用一份本地档案。手动求职用当前 AI 助手，定时任务按需调用 Codex CLI。

```mermaid
flowchart TD
    A[对话 · JobTrail Skill] --> B[当前 AI 助手]
    B <--> C[Node.js 求职规则与任务调度]
    D[Vue 本地看板] <--> C
    C <-->|定时分析| E[Codex CLI]
    C <-->|读写档案和操作记录| F[(SQLite)]
    C <-->|核对账号与授权| G[平台适配器 · ego-browser]
    G <--> H[招聘网站]
```

| 层次 | 职责 | 主要入口 |
| --- | --- | --- |
| 1 · 用户交互 | 接收指令，展示岗位、会话和面试 | `SKILL.md`、`dashboard/`（Vue 3） |
| 2 · AI 分析 | 对照简历和岗位要求，解释匹配理由、起草消息 | 当前 AI 助手、Codex CLI |
| 3 · 业务与调度 | 筛选去重、安排任务、校验授权和发送上限 | `jobs.mjs`、`workflows/`、`scheduler/` |
| 4 · 平台适配 | 通过 ego-browser 读取页面、执行操作、核对回执 | `platforms/`、`access/` |
| 5 · 存储与系统 | 管理 SQLite、简历附件、运行环境和登录启动项 | `core.mjs`、`backup.mjs`、`os/` |

你说「只看岗位」时，JobTrail 会跳过已处理的岗位，由 AI 对照简历解释匹配理由。你再说「只投第 2 个」时，助手会在提交前核对账号、岗位状态和授权。**回执不明确时标记为「待核实」，不自动重发。**

[Skill 说明](.agents/skills/jobtrail/SKILL.md) · [模块与执行流程](.agents/skills/jobtrail/references/architecture.md) · [平台操作](.agents/skills/jobtrail/references/browser.md) · [命令参考](.agents/skills/jobtrail/references/commands.md)

## 自动求职与授权

计划默认关闭。打开看板的 **自动求职 → 计划设置**，选择平台、时间和模式，核对预览后点「保存并开启」。

| 模式 | 何时发送 |
| --- | --- |
| 只看机会 | 只筛选岗位、同步进展，不发送 |
| 半自动 | 在「今天」逐条确认，执行前再次核对 |
| 全自动 | 仅在所选账号和勾选的动作范围内发送，BOSS 首次开聊需单独开启 |

- 后台任务使用已登录的 Codex CLI 及其账号额度。可以关闭看板，电脑需保持唤醒。未开启登录恢复时，重启后打开一次看板。
- 暂停计划只停止该计划的后续发送。要**完全停发**，还需撤销单独授予的代投、回复和跟进权限。
- 在「今天 → 查看日志与计划」查看结果。登录失效、验证码或限流会暂停对应平台，处理后再恢复。

[定时任务设置](.agents/skills/jobtrail/references/schedule.md) · [操作间隔与每日上限](.agents/skills/jobtrail/references/schedule.md#访问保护)

## 数据与隐私

简历、偏好、投递、聊天和授权记录保存在本机。AI 分析可能将相关内容发送给所用的模型服务。投递和发消息会把相应内容提交到招聘平台。

| Windows | macOS |
| --- | --- |
| `%LOCALAPPDATA%\JobTrail` | `~/.jobtrail` |

换机前说「备份本地求职数据」。把生成的整个备份目录复制到新电脑的 `backups/` 下，再让助手列出备份，选定时间点后确认恢复。备份含简历附件和授权，恢复后自动求职保持暂停。[备份与恢复](.agents/skills/jobtrail/references/commands.md#备份与恢复)

> [!IMPORTANT]
> `dashboard/index.html` 可能包含真实求职记录。分享项目请使用打包生成的 ZIP，避免直接压缩工作目录。

## 常见问题

**安装中断怎么办？** 说「检查并修复 JobTrail 环境」。如需完成系统授权或 ego lite 引导，操作后告诉助手「好了」。

**刷新看板为何没有新消息？** 刷新只读取本地记录。说「帮我查进展，只查回复」即可从平台同步。

**修改简历会同步到招聘网站吗？** 只更新本地版本。平台在线简历需另行修改。

## 开发与贡献

```text
.agents/skills/jobtrail/    Skill 说明、参考文档和业务脚本
  scripts/                  架构表中第 3–5 层的代码
dashboard/                  Vue 看板、简历编辑器和本地接口
scripts/                    演示、打包和发布检查
tests/                      自动化测试
```

看板使用 Vue 3 和 Leaflet，简历编辑器使用 ProseMirror，PDF 读写使用 PDF.js 和 PDFKit。

准备好 Git 和带 npm 的 Node.js 22.13+ 后，在仓库根目录执行以下命令。

```sh
npm ci
npm ci --prefix dashboard --include=optional
npm test
npm run package
```

`dist/` 下生成独立技能包 `jobtrail-skill.zip` 和完整版 `JobTrail.zip`。打包时看板会移入技能目录。

<details>
<summary>演示与发布检查</summary>

- `node scripts/demo.mjs` 使用虚构数据启动看板，禁用后台执行。
- `node scripts/check-package.mjs` 验证解压、依赖安装、看板接口和简历编辑器。
- `node scripts/check-skill.mjs` 在临时用户目录验证独立技能的首次安装和复查。

GitHub Actions 配置覆盖 Windows、macOS 和 Node.js 22、24。

</details>

[反馈问题](https://github.com/Obito-404/JobTrail/issues)时请附系统版本、复现步骤和脱敏后的报错。提交代码前请运行 `npm test`，修复缺陷时请补充回归测试。

## 许可

JobTrail 采用 [Apache License 2.0 附加 Commons Clause 1.0](LICENSE)。个人和企业可以免费使用、修改和分享，分发时须保留许可与署名。

未经另行授权，不得直接转卖、换皮销售，或提供价值全部或主要来自 JobTrail 功能的收费产品或服务。第三方组件沿用各自的许可。
