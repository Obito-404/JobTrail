# JobTrail 独立技能安装

使用能读取本地文件并执行命令的 AI 助手。首次安装需要联网。第一次使用也可以直接[下载完整版](https://github.com/Obito-404/JobTrail/releases/latest/download/JobTrail.zip)，解压后在助手中打开含「打开投递看板」的文件夹，跳到第 2 步。

## 1. 放好整个 jobtrail 文件夹

从[发布页](https://github.com/Obito-404/JobTrail/releases)下载 `jobtrail-skill.zip` 并解压。在助手中打开一个可写的工作文件夹，例如 Windows 的 `D:\求职` 或 macOS 的 `~/Documents/求职`。下表的路径都从这个文件夹开始。没有对应目录时可以让助手创建。

| 助手 | 将 `jobtrail` 放进 | 放好后的文件位置 |
| --- | --- | --- |
| [Codex](https://developers.openai.com/codex/skills/) | `.agents/skills/` | `.agents/skills/jobtrail/SKILL.md` |
| [WorkBuddy](https://www.codebuddy.cn/docs/workbuddy/From-Beginner-to-Expert-Guide/Function-Description/Project) | `.codebuddy/skills/` | `.codebuddy/skills/jobtrail/SKILL.md` |

保留 `scripts/`、`references/` 和 `dashboard/` 等内容。确认 `SKILL.md` 直接位于 `jobtrail/` 下，避免多套一层同名目录。

## 2. 确认助手能读取技能

在这个工作文件夹里新建对话，发送 **「打开 JobTrail，只检查本机，先不要安装」**。看到就绪状态或缺少的组件，说明助手已读到技能。

如果没有识别，把 `SKILL.md` 拖进对话，或复制下面一句并换成你的实际路径。

> 请读取 `D:\求职\.agents\skills\jobtrail\SKILL.md`，按其中的步骤检查本机环境，先不要安装或访问招聘网站。

WorkBuddy 独立包示例为 `D:\求职\.codebuddy\skills\jobtrail\SKILL.md`。完整版的技能在项目下的 `.agents/skills/jobtrail/`。

## 3. 选择第一次要做的事

- **「打开本地看板」** 只准备本地环境，无需登录招聘平台。
- **「打开 JobTrail」** 先检查本机，征得同意后按需安装。在线求职使用 ego lite 浏览器，按提示完成首次引导。就绪后默认访问前程无忧、BOSS 直聘、猎聘、智联招聘检查登录状态。只需登录要用的平台，也可说「只检查猎聘」。

上传简历或从已登录的平台读取，核对后保存到本机。网站简历保持原样。新档案默认只搜前程无忧，可指定多个平台。薪资可以待定。

> 在深圳找 AI 应用开发，薪资待定。这次只搜 BOSS 直聘和猎聘，给我匹配理由和原文链接，先别投。

安装不会授权投递或发消息。说「查进展」只同步，直接说「帮我跟进」只准备建议和草稿。要发出时，明确告诉助手投哪些岗位或发送哪条文案。[完整使用说明](https://github.com/Obito-404/JobTrail#快速开始)
