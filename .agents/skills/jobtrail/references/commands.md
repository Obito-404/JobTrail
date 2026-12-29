# 本地命令

从 Skill 目录运行 `node scripts/jobs.mjs <命令>`，或使用脚本的绝对路径。写入命令带 `--input <UTF-8 JSON 文件>`，支持 `--input -` 从标准输入读取。结果是 JSON。使用独立的 `--data-dir <路径>` 做模拟和验证，Windows 默认数据目录为 `%LOCALAPPDATA%/JobTrail`，macOS 为 `~/.jobtrail`。

按任务直接查阅[简历与偏好](profile.md)、[搜岗与匹配](search.md)、[投递与开聊](application.md)、[沟通与进展](communication.md)、[看板与复盘](dashboard.md)或[定时求职](schedule.md)。查询编号和回执时用同一数据目录。

| 命令 | 用途与输入 |
|---|---|
| `doctor [--platform 51job] [--local]` | 本机依赖、浏览器、简历和偏好检查。默认检查前程无忧、BOSS 直聘、猎聘和智联招聘。登录检测范围与实际搜岗、投递范围分开。可重复传入 `--platform` 限定范围，`--local` 仅检查本机。读取 `platforms[].login` 的实际结果，按[登录状态核实](browser.md#登录状态核实)处理。 |
| `profile [--brief] [--input file.json]` | `--brief` 返回 `outbound` 外发状态、偏好、[手动直投状态](profile.md#手动搜岗后) `manualApply`、本轮条件、住址配置标记和当前简历名称与 ID。`search` 是本轮条件摘要和缺项，可用 `--input` 临时覆盖。完整模式另含简历内容、账号和独立授权。`resumes` 返回当前一份或空列表。手动读取时同时返回 `versions` 和 `dataRevision`。 |
| `revision` | 只读本机业务数据版本 `dataRevision`，与看板快照一致。仅比较是否相同，不能用于替代写入版本或判断先后。 |
| `prefs-save` | 只传长期修改的字段和原 `profile.versions`，两者放在同一层。仅首次创建偏好可以省略版本。不同字段按最新值合并。 |
| `prefs-preview` | 只读试算本地岗位。传偏好字段，省略 `versions`。返回本轮条件、修改前后数量和主要排除原因。 |
| `resume-text` | 读取当前简历正文，或从当前 PDF 原件提取文字。传 `{"file":"PDF 的绝对路径"}` 可先提取新文件。结果供核对和编辑，未读出文字的页码在 `unreadablePages`。 |
| `resume-save` | 将用户确认的简历保存为当前简历并返回 `id`。传 `label`、`content` 和 `facts`，同时传 `currentId`，取原 `profile.resumes[0].id`，无简历用 `null`。有原件时另传绝对路径 `file`。 |
| `resume-versions`、`resume-restore` | 列出本地历史版本、预览指定内容，或确认后切换唯一的当前简历。 |
| `manual-apply-save` | 长期设置[手动搜岗后的投递方式](application.md#手动搜岗后的投递方式)。传 `mode` 和原 `profile.versions`。`skip` 只筛选，`direct` 授权已选平台当前核实的账号直投。兼容 `ask`，默认只筛选。仅本次的指令不写入。 |
| `grant-save` | 按平台和账号分别设置持续代投 `apply`、自动回复 `reply`、主动跟进 `followup`，省略 kind 时为代投。暂停时指定同样的类型和账号，传 `enabled: false`。 |
| `automation` | 读取看板的[自动求职](schedule.md)计划、可选平台、账号变更、下次时间、异常和最近运行。 |
| `intervals` | 读取手动和自动共用的 `values`、版本 `revision`、默认值与范围 `fields`。只读本机数据。 |
| `intervals-save` | 只写用户要求的秒数，带上刚读到的版本。首次示例 `{"revision":null,"values":{"pageSeconds":5,"crossPlatformSeconds":2,"sendSeconds":25,"jitterSeconds":2}}`。`jitterSeconds` 是额外随机等待的上限，可设为 0–10 秒的整数，默认 2 秒，设为 0 关闭。恢复默认传最新 `revision` 和 `reset:true`。冲突时重新读取，不能覆盖其他窗口的修改。 |
| `access-step --platform boss` | 翻页、加载更多或切会话前使用一次，自动等到允许操作。看板任务另加 `--run-id`。禁止用于外发或重复计入已有保护的入口。 |
| `access-resume` | 用户明确确认已处理后，取 `automation` 的计划版本 `revision`、对应平台的 `heldAt` 和平台标识 `resumePlatform` 解除暂停。限流未到期无法恢复。 |
| `automation-save` | 提交最新 `revision`、`accountKey` 和完整 `config`。暂停只传 `revision` 和 `pause:true`。正式调整时加 `--start` 同步独立后台，测试数据目录不加。 |
| `review-save`、`review-item` | [半自动模式](schedule.md)保存候选和回复草稿，单次确认轮次读取对应目标。 |
| `run-log` | 查询最近一轮本地日志。可用 `--input` 指定 `runId` 和增量游标 `after`，返回按顺序排列的事件。 |
| `activity-save` | 自动任务报告[当前处理步骤或跳过原因](schedule.md#运行日志)，只接受本轮平台和已定义的枚举。 |
| `schedule-plan` | 预览任务和授权。看板定时执行时加 `--run-id`，仅返回本轮实际范围。 |
| `interview-save` | 把已确认的安排登记到唯一对应的投递。输入 `platform, account, jobId` 或会话 `threadId`，以及 `date`（YYYY-MM-DD）、`time`（HH:mm）、`evidence`，可填 `mode, place`。同场幂等，时间冲突交给用户核对。 |
| `account-save` | 保存用户已核实的当前平台账号标识，供后续搜岗、投递、查进展和跟进复用。 |
| `jobs-save` | 写入观察到的岗位数组。返回新增或变更的 ID，以及每条成功入库的 `receipts`（含 `wasNew`）。 |
| `outbound`、`outbound-save` | 查询、[暂停所有外发或恢复](schedule.md#暂停计划与完全停发)。恢复须带最新外发版本，独立于计划版本。 |
| `search-start` | 创建[增量搜索](search.md#分批搜岗与本地检查)，用 `requestId` 防止重复创建。绑定平台、账号、偏好和当前简历，返回 `round.id` 与 `nextBatchId`。 |
| `search-batch` | 传 `roundId,batchId,platform,account,jobs` 保存本批和进度，返回 `detailIds`、下一批编号和简要统计。无批次编号的旧调用仍返回原始回执。 |
| `search-assess` | 在原轮次和批次提交 `matches`、`assessments` 或 `blocked`，匹配写入和进度更新一起提交。 |
| `search-status`、`search-finish` | 前者不传输入列未完成轮次，传 `roundId` 读取断点和统计。后者以 `roundId` 结束已逐项处理的轮次并汇总。 |
| `opportunities [--platform 51job]` | 多平台可重复指定。用 `{"phase":"assess","after":null}` 开始分批复核，后续传返回的 `nextAfter`。 |
| `jobs [--platform 51job]` | 用 `--job <ID>` 查岗位，`--input` 可传本轮条件。`screen` 为硬条件初筛。`applicationCheck` 合并当前账号的最新有效评估，收藏列表同理。投递前按[机会池](search.md#本地机会池)核对资格和授权。 |
| `search-report` | 兼容旧的累计报告，汇总本轮实际观察、去重、入库、初筛和匹配结果。提供 `roundId` 和 `revision` 时保存当日统计，无 ID 时只读。输入见[本轮找岗统计](search.md#本轮找岗统计)。 |
| `favorites [--platform boss]`、`favorite-save` | 查询岗位收藏或按平台和岗位 ID 设置收藏状态。 |
| `history-save` | 合并平台确认的投递、主动开聊和发简历，可核实本地待核实投递。`receipts` 返回核实后的动作 ID。 |
| `history [--kind apply\|contact\|resume_sent] [--platform 51job] [--account 主账号]` | 查询已确认的求职记录，按发生日期倒序排列，日期未知的排在末尾。 |
| `progress [--reply waiting\|replied\|unchecked] [--kind apply\|contact\|resume_sent] [--platform 51job] [--company 公司名]` | 按动作和回复状态查询本地进度。支持 `--account` 和 `--job`。 |
| `progress-save` | 写入新核实的岗位或会话主状态和已读未回标记。返回本轮有变化的记录。 |
| `pipeline [--stage 进展]` | 按当前进展 `currentStage` 查岗位和已读标记。支持 `--platform`、`--account`、`--job`、`--thread` 和 `--company`。 |
| `reserve`、`finish` | 用唯一 `requestId` 登记一次外部动作，按原 `id` 和 `actionUid` 写回结果。已尝试点击后，只有平台明确拒绝才传 `platformRejected:true` 记失败。 |
| `pending [--platform 51job] [--account 主账号] [--job <ID>] [--thread <ID>]` | 只读待核实动作，列出原 `id`、`actionUid`、目标、时间、阶段和[核对方法](application.md#动作登记)。不含消息正文、简历和操作凭据。 |
| `apply-report` | 按本轮目标和实际动作 ID 汇总各平台投递结果。提供 `roundId` 和 `revision` 时保存当日统计，无 ID 时只读。输入见[本轮投递统计](application.md#本轮投递统计)。 |
| `actions [--platform 51job] [--account 主账号] [--job <ID>]` | 读取动作、确认状态与凭据。 |
| `messages-save`、`messages [--platform 51job] [--account 主账号] [--thread <会话ID>]` | 按平台、账号、会话和消息 ID 保存并读取可见消息。 |
| `chat-save`、`chats [--platform boss] [--account 主账号] [--company 公司名] [--thread <会话ID>]` | 归档单个会话，查目录。带会话 ID 时返回双方消息、系统提示与已核实的发送记录。 |
| `draft-save`、`drafts [--platform boss] [--account 主账号] [--thread 会话ID]` | 保存或查询未发和待核实的消息。输入 `platform, account, threadId, operation, text, reason`。详见[沟通与进展](communication.md)。 |
| `greeting-draft` | 按已存岗位、招呼偏好和本次提供的简历事实试写一句。只读，未填齐时返回缺项。 |
| `summary`、`analytics` | 本地摘要和效果分析。汇总全部平台，无需登录。 |
| `company-save`、`match-save` | 修改单家公司偏好、保存长期方向下的匹配依据。临时方向的判断只写 `assessments`。 |
| `inbox`、`followups` | 待查看来信和可跟进会话，默认使用已确认的当前平台账号。可按平台、账号、公司、会话或岗位过滤。 |
| `thread-save`、`sync-save` | 保存跟进开关、来信处理结果或本次平台同步范围。 |
| `repair-plan` | 列出缺少详情、地址或平台坐标的岗位。支持 `--platform` 和 `--input` 指定 `{"limit":10}`。传 `{"reason":"schedule","limit":10}` 优先核实仍有机会的岗位作息。 |
| `backup`、`backups`、`restore` | 创建、列出和恢复本机备份。 |

## 平台账号

先从 `profile.activeAccounts` 读取已保存的当前账号标识，并核对当前平台页面的登录身份。用户更换账号或确认新的标准时，用 `account-save` 保存实际核对结果。例如 `{"platform":"51job","account":"已确认的账号标识","label":"页面显示名称","sourceUrl":"https://we.51job.com/pc/my/myjob","evidence":"个人中心显示当前账号"}`。可另传带时区的 `checkedAt`。同一平台以最近核对的当前账号为准，搜岗批次和发送登记使用对应的 `account`。若实际切换账号，更新该记录后继续。核对历史记录时按真实账号和平台凭据归属。

## 备份与恢复

运行 `node scripts/jobs.mjs backup`。数据库快照和引用的简历原件保存在本机数据目录的 `backups/<id>/`，包含个人信息和已保存的授权。用 `backups` 列出备份，不把备份放进 Git。用户确认要恢复指定时间点后，用 `restore --input` 传 `{"id":"备份ID","confirm":true}`。恢复会替换该数据目录的现有记录、偏好和授权。先校验数据库和附件，自动备份现有数据后在事务里恢复。恢复后重新读档案并说明恢复的授权范围。

恢复后自动计划保持停用。`pending` 中从备份恢复的动作只核实回执，不得续点。若 `restore` 返回 `missingReceipts`，说明本机有已尝试或已核实的外发记录未被备份覆盖，所有外发自动暂停。结合平台历史和 `previousBackup` 指向的恢复前备份核对缺失记录，补齐后再按用户授权[恢复外发](schedule.md#暂停计划与完全停发)。
