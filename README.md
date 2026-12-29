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

**第一次使用，推荐[下载完整版 JobTrail.zip](https://github.com/Obito-404/JobTrail/releases/latest/download/JobTrail.zip)。** 只需能读取本地文件并执行命令的 AI 助手。首次安装需要联网。

[GitHub Actions](https://github.com/Obito-404/JobTrail/actions/runs/51493889573) 已在 Windows 和 macOS（Apple 芯片）上通过 Node.js 22、24 的测试，覆盖本地环境、看板及安装包。macOS 上的 ego lite 安装与首次引导、在线求职流程和 Intel 机型仍待真机验证。

1. **打开文件夹。** 完整解压到可写目录，在助手里打开含 `README.md` 和「打开投递看板」的 `JobTrail` 文件夹。用源码时打开仓库根目录。
2. **说「打开 JobTrail」。** 助手会先检查本机，缺少组件时征得同意再安装。在线求职会用到浏览器 ego lite，请按提示完成首次引导。环境就绪后，助手默认访问上方四个平台检查登录状态。只需在你要用的平台扫码或验证。只想用一个平台，也可以说「打开 JobTrail，只检查 BOSS 直聘」。
3. **试搜一次。** 上传简历，或选择从已登录的平台读取。核对预览后保存到本地，招聘网站上的简历保持原样。告诉助手工作地点、方向和月薪（可待定）。新档案默认只搜**前程无忧**，可以指定一个或多个平台。

> 在深圳找 AI 应用开发，月薪 15K 起，双休优先。今天只看岗位，列出匹配理由和原文链接，先不投递。

**安装不会授权投递或发消息。** 只看本地记录可以直接说「打开本地看板」，无需安装 ego lite 或登录招聘平台。完整版也可双击 Windows 的 `打开投递看板.cmd` 或 macOS 的 `打开投递看板.command`。

已经会安装技能？可单独[下载 jobtrail-skill.zip](https://github.com/Obito-404/JobTrail/releases/latest/download/jobtrail-skill.zip)，按包内的 [安装说明](.agents/skills/jobtrail/README.md) 操作。两个包选一个即可。[查看所有版本](https://github.com/Obito-404/JobTrail/releases)

<details>
<summary>助手没识别 JobTrail？查看路径示例</summary>

完整版已包含技能。确认助手打开的是解压后的项目根目录，在新对话里复制这句话。

> 请读取当前项目的 `.agents/skills/jobtrail/SKILL.md`，按里面的步骤检查本机环境，先不要安装或访问招聘网站。

看到本机就绪状态或缺少的组件，说明助手已经能使用技能。例如，解压到 `D:\JobTrail` 时，完整路径是 `D:\JobTrail\.agents\skills\jobtrail\SKILL.md`。安装独立包时，[Codex](https://developers.openai.com/codex/skills/) 使用项目下的 `.agents/skills/`，[WorkBuddy](https://www.codebuddy.cn/docs/workbuddy/From-Beginner-to-Expert-Guide/Function-Description/Project) 使用 `.codebuddy/skills/`。源码里的看板在项目根目录，单独安装请用独立包。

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
| 找岗位 | 在 BOSS 直聘和猎聘找深圳的开发岗位，只列候选，先别投。 |
| 试算条件 | 月薪下限调到 18K，还剩多少岗位？先别改偏好。 |
| 选择投递 | 这次只投刚才列表里的第 2 和第 5 个岗位。 |
| 查进展 | 同步 HR 来信和面试安排，先别回复。 |
| 回复 HR | 请把刚才确认的回复发给第 1 个会话的 HR。 |
| 写跟进草稿 | 找出超过 3 天没回复的会话，结合前文写跟进草稿。 |
| 发送跟进 | 把第 2 条跟进草稿发到对应的原会话。 |
| 改简历 | 打开简历编辑器，我想调整排版并导出 PDF。 |
| 复盘 | 按平台比较已发简历数、回复率和面试邀约数。 |

在 **偏好 → 手动搜岗后** 选好默认行为。你说「帮我找岗位」时，助手会先读本机设置。

- **只筛选，不投递**。先给候选和匹配理由。你随时可以指定要投的岗位。
- **符合条件直接投**。按当前偏好，在已授权账号上直接投递与简历中高匹配的岗位，无需逐条确认。新账号需单独授权。缺少求职方向或工作地点时直投暂停，补齐后原授权可恢复。首次开聊或额外隐私授权须另行指定。

「条件不明确时投递」决定允许哪些信息暂时未知。本轮说「只看」「先别发」或「只投这几个」时，以本轮指令为准。查进展或准备草稿不会触发投递。定时计划独立运行。

助手和看板按同一套规则筛选。比如期望月薪 10–20K，按**招聘月薪下限**判断，8–15K 排除，18–25K 通过。若要求公司有 100–499 人，标注 50–149 人的岗位会列为**待核实**。即使允许「公司条件」不明，也要先核实人数才能投递或开聊。

改薪资门槛、工作地点等条件后，JobTrail 会立即重新筛选。简历、岗位和求职方向等匹配依据没变时，仍达标的岗位可以沿用已保存的中高匹配分析。搜岗中断后，会先读本批已保存且仍在 24 小时内的详情。

## 项目架构

对话和看板共用一份本地档案。手动求职用当前 AI 助手，定时任务按需调用 Codex CLI。

连接本机服务的看板每 5 秒检查一次数据变更，切回标签页时立即检查。通过聊天更新的记录会自动显示。简历和偏好有未保存的编辑时保留草稿，保存时遇到同一项冲突会提示核对。直接打开离线快照只会显示生成时的数据。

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

你说「只看岗位」时，JobTrail 会跳过已处理的岗位，由 AI 对照简历解释匹配理由。你再说「只投第 2 个」时，助手会在提交前核对账号、岗位状态和授权。**回执不明确时标记为「待核实」，不自动重发。** 在看板「今天」点击「查看操作」，可以看到原操作编号、点击阶段和核对方法。也可以直接说「只帮我核实上次超时的投递」。

手动明确指定对象和动作后，助手可以[根据当前页面核对并操作](.agents/skills/jobtrail/references/application.md#手动现场核对)，例如核实智联「同意并投递」的同意范围，或在没有原生消息编号时核对聊天标题和末条消息。持续授权、自动求职和看板单条确认仍使用严格校验。

**猎聘岗位页的「聊一聊」可能直接发出招呼。** 只有你明确允许对指定岗位使用平台默认招呼时，助手才会先登记再点击，之后只核实发送结果。BOSS 的默认招呼也需要单独授权。若你指定猎聘招呼原文，助手只会在已打开的空会话中核对后发送。

[Skill 说明](.agents/skills/jobtrail/SKILL.md) · [模块与执行流程](.agents/skills/jobtrail/references/architecture.md) · [平台操作](.agents/skills/jobtrail/references/browser.md) · [命令参考](.agents/skills/jobtrail/references/commands.md)

## 自动求职与授权

计划默认关闭。定时执行需要本机已登录的 [Codex CLI](https://developers.openai.com/codex/cli/reference/#codex-login) 和能访问招聘平台的 ego lite。手动使用其他助手或只看本地记录无需配置 Codex CLI。

打开看板的 **自动求职 → 计划设置**，确认 Codex 登录状态、招聘平台账号、时间和发送范围，核对预览后点「保存并开启」。尚未登录时可以「仅保存」，登录后点「重新检查」。

| 模式 | 何时发送 |
| --- | --- |
| 只看机会 | 只筛选岗位、同步进展，不发送 |
| 半自动 | 在「今天」逐条确认，执行前再次核对 |
| 全自动 | 仅在所选账号和开启的任务范围内自动投递、回复和跟进，BOSS 首次开聊需单独开启 |
| 自定义 | 分别勾选允许自动发送的操作 |

- 后台使用本机 Codex CLI 当前账号的额度。可以关闭看板，电脑需保持唤醒。未开启登录恢复时，重启后打开一次看板。
- 暂停计划只影响这份计划。在「今天」或「自动求职」点击「暂停所有外发」可拦截本机 JobTrail 的投递、开聊、简历发送、回复和跟进。搜岗、同步和草稿继续可用。恢复后按原授权执行，之前排队的批准需重新确认。若要撤销全部授权，见[完全停发](.agents/skills/jobtrail/references/schedule.md#暂停计划与完全停发)。
- [增量搜岗](.agents/skills/jobtrail/references/search.md#分批搜岗与本地检查)会逐批保存结果。中断后可以说「继续上次搜岗」。助手会先核对账号、偏好、简历与任务范围，再继续处理未完成的岗位。
- 新计划默认不设每日投递上限。在「自动求职」里可填写每日上限，留空即可取消。旧计划保存的额度和账号授权仍有效。手动和自动共用操作间隔，自动求职每个平台每轮最多尝试发送 30 次。
- 点击超时后先查原岗位或会话，不重复发送。同一平台有 3 笔已尝试或从备份恢复的外发结果待核实时，暂停该平台的新外发，核实后不足 3 笔自动解除这项限制。
- 在「今天 → 查看日志与计划」查看结果。登录失效、验证码或限流会暂停对应平台，处理后再恢复。

[定时任务设置](.agents/skills/jobtrail/references/schedule.md) · [操作间隔与外发保护](.agents/skills/jobtrail/references/schedule.md#访问保护)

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
- `node scripts/check-lifecycle.mjs` 在临时数据库中验证同一岗位从搜岗、投递、跟进、两轮面试到入职的流程，另测拒绝、归档等分支。招聘平台与时间均为模拟。加 `--json` 可输出各阶段的记录。
- `node scripts/check-package.mjs` 验证解压、依赖安装、看板接口和简历编辑器。
- `node scripts/check-skill.mjs` 在临时用户目录验证独立技能的首次安装和复查。

GitHub Actions 在 Windows 和 macOS 上分别运行 Node.js 22、24 的测试，包含完整版和独立技能包的解压及本地初始化检查。

</details>

[反馈问题](https://github.com/Obito-404/JobTrail/issues)时请附系统版本、复现步骤和脱敏后的报错。提交代码前请运行 `npm test`，修复缺陷时请补充回归测试。

## 许可

JobTrail 采用 [Apache License 2.0 附加 Commons Clause 1.0](LICENSE)。个人和企业可以免费使用、修改和分享，分发时须保留许可与署名。

未经另行授权，不得直接转卖、换皮销售，或提供价值全部或主要来自 JobTrail 功能的收费产品或服务。第三方组件沿用各自的许可。
