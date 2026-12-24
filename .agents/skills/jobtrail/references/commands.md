# 本地命令

从 Skill 目录运行 `node scripts/jobs.mjs <命令>`，或使用脚本的绝对路径。写入命令带 `--input <UTF-8 JSON 文件>`，支持 `--input -` 从标准输入读取。结果是 JSON。使用独立的 `--data-dir <路径>` 做模拟和验证，Windows 默认数据目录为 `%LOCALAPPDATA%/JobTrail`，macOS 为 `~/.jobtrail`。

| 命令 | 用途与输入 |
|---|---|
| `doctor [--platform 51job] [--local]` | 本机依赖、浏览器、简历和偏好检查。默认检查前程无忧、BOSS 直聘、猎聘和智联招聘。登录检测范围与实际搜岗、投递范围分开。可重复传入 `--platform` 限定范围，`--local` 仅检查本机。读取 `platforms[].login` 的实际结果，按[登录状态核实](browser.md#登录状态核实)处理。 |
| `profile [--input file.json]` | 读取当前简历、长期偏好和授权。`resumes` 返回当前一份或空列表。`search` 是本轮条件摘要和缺项，可用 `--input` 临时覆盖。 |
| `prefs-save` | 持久化合并偏好，传入这次明确要长期修改的字段。只传要改的字段。 |
| `prefs-preview` | 只读试算本地岗位。返回本轮条件、修改前后数量和主要排除原因。输入格式同 `prefs-save`。 |
| `resume-text` | 读取当前简历正文，或从当前 PDF 原件提取文字。传 `{"file":"PDF 的绝对路径"}` 可先提取新文件。结果供核对和编辑，未读出文字的页码在 `unreadablePages`。 |
| `resume-save` | 将用户确认的简历保存为当前简历并返回 `id`。传 `label`、`content` 和 `facts`，有原件时另传绝对路径 `file`。 |
| `resume-versions`、`resume-restore` | 列出本地历史版本、预览指定内容，或确认后切换唯一的当前简历。 |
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
| `search-batch` | 分批保存搜岗列表并按账号检查此前处理记录和列表硬条件，返回原始入库回执、需要读取详情的 `detailIds`、可复用的 `reused` 和排序依据 `ranking`。 |
| `opportunities [--platform 51job]` | 只读本地机会池。按当前生命周期去重，返回分组统计和候选。 |
| `jobs [--platform 51job]` | 含硬条件结果的岗位记录。可用 `--input` 传本轮偏好覆盖值，适用 `--job <ID>` 只读这轮岗位。 |
| `search-report` | 汇总本轮实际观察、去重、入库、初筛和匹配结果。提供 `roundId` 和 `revision` 时保存当日统计，无 ID 时只读。输入见[本轮找岗统计](#本轮找岗统计)。 |
| `favorites [--platform boss]`、`favorite-save` | 查询岗位收藏或按平台和岗位 ID 设置收藏状态。 |
| `history-save` | 合并平台确认的投递、主动开聊和发简历，可核实本地待核实投递。`receipts` 返回核实后的动作 ID。 |
| `history [--kind apply\|contact\|resume_sent] [--platform 51job] [--account 主账号]` | 查询已确认的求职记录，按发生日期倒序排列，日期未知的排在末尾。 |
| `progress [--reply waiting\|replied\|unchecked] [--kind apply\|contact\|resume_sent] [--platform 51job] [--company 公司名]` | 按动作和回复状态查询本地进度。支持 `--account` 和 `--job`。 |
| `progress-save` | 写入新核实的岗位或会话主状态和已读未回标记。返回本轮有变化的记录。 |
| `pipeline [--stage 进展]` | 按当前进展 `currentStage` 查岗位和已读标记。支持 `--platform`、`--account`、`--job`、`--thread` 和 `--company`。 |
| `reserve`、`finish` | 登记一次外部动作，再写回平台结果。 |
| `apply-report` | 按本轮目标和实际动作 ID 汇总各平台投递结果。提供 `roundId` 和 `revision` 时保存当日统计，无 ID 时只读。输入见[本轮投递统计](#本轮投递统计)。 |
| `actions [--platform 51job] [--account 主账号] [--job <ID>]` | 读取动作、确认状态与凭据。 |
| `messages-save`、`messages [--platform 51job] [--account 主账号] [--thread <会话ID>]` | 按平台、账号、会话和消息 ID 保存并读取可见消息。 |
| `chat-save`、`chats [--platform boss] [--account 主账号] [--company 公司名] [--thread <会话ID>]` | 归档单个会话，查目录。带会话 ID 时返回双方消息、系统提示与已核实的发送记录。 |
| `greeting-draft` | 按已存岗位、招呼偏好和本次提供的简历事实试写一句。只读，未填齐时返回缺项。 |
| `summary`、`analytics` | 本地摘要和效果分析。汇总全部平台，无需登录。 |
| `company-save`、`match-save` | 修改单家公司偏好、保存本轮匹配依据。 |
| `inbox`、`followups` | 待查看来信和可跟进会话，默认使用已确认的当前平台账号。可按平台、账号、公司、会话或岗位过滤。 |
| `thread-save`、`sync-save` | 保存跟进开关、来信处理结果或本次平台同步范围。 |
| `repair-plan` | 列出缺少详情、地址或平台坐标的岗位。支持 `--platform` 和 `--input` 指定 `{"limit":10}`。传 `{"reason":"schedule","limit":10}` 优先核实仍有机会的岗位作息。 |
| `backup`、`backups`、`restore` | 创建、列出和恢复本机备份。 |

## 摘要和跟进

摘要中 `generatedAt` 是本地统计时间，`latest` 是各平台最近一次单条进展或消息核对时间，`syncs` 另记各范围的检查结果。不能把某个会话刚核对过说成整个平台已同步。今日按北京时间。`newEligible` 是初筛数，`newMatched` 是其中已用当前简历确认的中高匹配数。历史补录不会算作新机会。

`inbox` 列出末条为 HR 来信且尚未处理的会话，含尚未关联投递的 `messageOnly`。逐条核对原会话和实际意图，平台通知与无需答复的客套话可用 `thread-save` 标记。传 `platform`、`account`、`threadId` 和下列字段之一。

1. `stopped: true` 暂停该会话跟进与持续自动回复，`false` 恢复。
2. `handledId` 标记最新来信已处理，`null` 撤销。下一条来信单独判断。
3. `needsReply` 为布尔值或 `null`，同时提供本次核对的 `checkedAt` 和 `evidence`。仅对当时末条消息生效。

`pipeline` 保留平台核实的 `stage`，展示与筛选使用 `currentStage`。平台进展有 `waiting`、`talking`、`interview`、`rejected`，待核实为 `unknown`。登记面试后停止常规跟进，按面试进展筛选可用 `scheduled`、`interviewing`、`awaiting_result`、`passed`、`offer`、`accepted`、`onboarded`、`interview_failed`、`declined`、`cancelled`、`expired` 和 `needs_review`。同步平台状态时仍只写平台核实的进展。

`interviews [--platform boss]` 读取本地面试和平台场次。`boss-interviews-save --input file.json` 保存已核实的面试列表，输入为 `{"account":"已核对账号","checkedAt":"带时区的 ISO 时间","sourceUrl":"https://www.zhipin.com/web/geek/recommend?tab=3&page=1","rows":[...]}`，其中 `rows` 来自 `readBossInterviewPage`，保存岗位 ID、原链接、公司、岗位、日期时间、地点、方式、招聘联系人、平台 `status`（`arranged`、`cancelled`、`expired`）及 `evidence`。可选 `chatAssessments` 使用相同岗位和场次的已存消息 ID 作为核对依据。旧面试的手动状态和不同日期保留，平台证据在 `platformAppointments` 中显示。仅有面试安排不会生成投递或发简历历史。详见[同步 BOSS 面试安排](browser.md#同步-boss-面试安排)。

`lastInboundAt`、`lastOutboundAt`、`lastSyncAt` 分别是可核实的来信、发信和核对时间。`followupCount` 只统计已确认的 `follow-up:` 动作。`followupReason` 给出跳过原因。`followups --input` 可传 `{"followupDays":3,"maxFollowups":2}` 覆盖本轮间隔与次数上限，按完整 24 小时计。长期值用 `prefs-save`。跟进时把相同覆盖值传给 `reserve.override`。每次用最新我方消息 ID 生成 `follow-up:<ID>`，收到回信先处理来信。

`pipeline --stage unanswered` 查看长期未回复的岗位。按长期偏好跟进满次数后，再等一个完整间隔仍无回复才归档。次数或间隔设为零时关闭自动归档。同步到新回复后恢复。归档只影响该岗位，公司其他岗位仍可参与筛选。

`analytics` 的简历回复率按确认发出简历的岗位或会话去重。分母只包含有后续来信或已核对未回的记录。单有投递回执、当前主状态或已读标记不足以认定有无回信。没有已核实样本时为 `null`。招呼文案按每个会话首次已确认且带 `variant` 的消息分组，缺少可信时间或回信证据时单列待核实。当前邀约率 `interviewRate` 按当前面试邀约数除以本组全部已发简历或招呼数计算，分母为零时返回 `null`。状态变化后这个比例也会变。

## 距离和公司

距离偏好示例为 `{"maxDistanceKm":30,"preferredDistanceKm":10,"unknownDistance":"review","preferredAreas":["横沥镇"],"excludedAreas":["某镇"]}`。上限和优先距离用正数，清空用 `null`，默认均未设。未知距离可选 `keep` 保留、`exclude` 排除或默认 `review` 在有硬上限时待核实。按工作地址换算直线距离，公司办公地址仅供参考。多地点有超限或排除区域时先核实实际到岗地址。住址沿用看板。坐标换算共用看板的 gcoord 依赖，在 `doctor --local` 返回的 `dashboard.path` 下运行 `npm ci` 安装。缺依赖时无法换算的平台点保留待核实。

`company-save` 示例为 `{"name":"某科技有限公司","mode":"blocked"}`。可用 `prefer`、`avoid`、`blocked`、`remove` 表示优先、降低推荐、屏蔽、清除。用公司名或已核实的工商全称精确匹配，不做模糊合并。行业和公司性质沿用 `required` 与 `preferred`，由当前模型检查。

`favorite-save` 输入如 `{"platform":"boss","id":"岗位ID","company":"某科技有限公司","favorite":true}`。取消时将 `favorite` 设为 `false`。公司名可选，用于防止误改更换了公司的岗位。`favorites` 按收藏时间倒序返回，支持 `jobs` 的平台、岗位和临时偏好参数。收藏包含未选平台和已屏蔽岗位，筛选时仍需遵守本轮范围。收藏和屏蔽互相独立，不改变采集日期或历史投递。

## 本轮搜岗条件

1. 开始搜岗前读 `profile`。档案缺省平台为前程无忧。用户点名的平台写入本轮 `platforms`。先用已存和本轮提供的信息，只有缺少无法开展查询的条件时才集中问缺的项。有明确公司、岗位或链接时按已知范围继续。薪酬待定时带上「薪酬待定」并继续搜。
2. 临时调整以本轮条件为基础。比如已选东莞，用户说「这次也看深圳」，用 `{"locations":["东莞","深圳"]}` 作为覆盖。明确要长期修改时，从最新的 `profile.preferences` 合并指定字段，经 `prefs-save` 保存后重读档案。网页保存后也重读档案。
3. 用 `profile --input` 核对覆盖，显示 `search.summary` 的关键条件和本轮其他明确要求，条件可用时直接开始。`search.missing` 列的是待补字段，`preferences` 仍是持久化的值。给 `jobs --input` 及授权投递的 `reserve.override` 传这轮同一份覆盖。查询本轮结果时，用对应的 `--platform` 和观察到的 `--job` ID 限定范围。

## 平台账号

先从 `profile.activeAccounts` 读取已保存的当前账号标识，并核对当前平台页面的登录身份。用户更换账号或确认新的标准时，用 `account-save` 保存实际核对结果。例如 `{"platform":"51job","account":"已确认的账号标识","label":"页面显示名称","sourceUrl":"https://we.51job.com/pc/my/myjob","evidence":"个人中心显示当前账号"}`。可另传带时区的 `checkedAt`。同一平台以最近核对的当前账号为准，搜岗批次和发送登记使用对应的 `account`。若实际切换账号，更新该记录后继续。核对历史记录时按真实账号和平台凭据归属。

## 本地机会池

找工作先运行 `node scripts/jobs.mjs opportunities`，平台可重复指定。默认读取偏好平台。用 `--input` 传 `{"phase":"assess","limit":20,"offset":0}` 可分页查看各组。省略 phase 返回全部分组，手动临时条件用 override。定时任务沿用运行范围和已存偏好。先取得本轮候选 ID，再逐批处理，写入后重新读取，避免翻页时漏过变动的记录。

- ready 为已确认匹配且硬条件通过或允许缺项。用 jobs 按平台和 ID 读详情。提交前仍要核实当前页面、账号、有效性、授权、历史和实际简历。
- chat 为已有沟通但没有确认发过简历。先查 pipeline、actions、chats，再核对原会话及当前岗位。verify 先核实历史操作和回执。已有动作凭据用 history-save 或原动作 finish。入口写「继续沟通」时，先核对原会话，避免重复发信。
- 已核实同账号、同岗位只有沟通，原会话和岗位页均确认尚未发简历，且有可用的正式投递入口时，按授权在 apply 的 reserve 里填 unsentEvidence，写明当前页面和会话的具体依据。半自动流程在 review-save 和单条确认时也核对这一项。需要有效的中高匹配，已拒绝、归档、已发过、待确认或进面试的岗位跳过。只允许正式投递，禁止重复首次开聊。没有确认凭据时继续留待核对。
- assess 用当前简历比对 JD，有明确依据才用 match-save 保存。缺详情先从原链接补本轮候选。保留新搜索的访问预算。结束后单独汇报本地机会复核、实际发送和剩余数量，线上 search-report 只记实际搜到的岗位。

## 分批搜岗与本地检查

新机会搜岗时，先按[本轮找岗统计](#本轮找岗统计)建立 `roundId`。每次采集一页或一批实际可见的列表后，立即调用 `node scripts/jobs.mjs search-batch --input <本批 JSON>`。把原生岗位 ID、链接和列表可见字段传入，未知字段留给详情核实。示例输入如下。

```json
{
  "roundId": "本轮统计 ID",
  "platform": "boss",
  "account": "已核对的当前账号标识",
  "override": {"locations":["东莞"],"platforms":["boss"]},
  "jobs": [
    {"id":"A","title":"AI 应用工程师","company":"示例公司","location":"东莞","monthlyMinCny":12000},
    {"id":"B","title":"智能体开发","company":"另一家公司","location":"东莞","monthlyMinCny":15000}
  ]
}
```

`receipts` 按本批入库条目返回 `platform`、`id`、`wasNew` 及 `check`。仅打开 `detailIds` 返回的岗位详情。其他结果保留原始回执并据此汇报。

| `check.status` | 本地判断及处理 |
|---|---|
| `already` | 当前平台账号已有已确认投递、发简历、开聊或相关会话进展，交由查进展和跟进处理。 |
| `pending` | 此前有待核实的提交或发信，先核实原动作。 |
| `excluded` | 列表已有明确的硬条件排除依据。 |
| `repeat` | 同一批或本轮已记录的同平台岗位。 |
| `detail` | 仍值得核对的机会，`initial` 和 `reasons` 是列表初筛依据。 |

仅已收录、此前确认失败和同公司其他岗位继续参与筛选。前置检查以平台、已核对账号和原生岗位 ID 为准，黑名单及面试跳过规则按公司匹配。列表缺少的条件在详情页核实，最终硬条件沿用 `jobs --input` 的结果。`search-report` 每批及时更新，后续批次复用已记录的岗位 ID 并跳过重复的详情处理。详情补录沿用 `jobs-save`，有实际核对结果时再记录 `assessments`。用户明确要求重新查看某个已有机会时，按其指定范围读取本地资料并核实原页。实际发送前仍用 `reserve` 登记并核对。

## 本轮找岗统计

在线搜岗开始时为此轮生成唯一 `roundId`（可运行 `node -p "require('node:crypto').randomUUID()"`）。将选定平台的 `observed` 初始为空列表、`receipts` 和 `assessments` 初始为空数组，使用 `revision:1` 调用 `node scripts/jobs.mjs search-report --input <本轮 JSON>` 保存。本轮分批采集及核对后以同一 ID 传完整累计资料，每次更新递增 `revision`，结束再保存最终统计并汇报。重试同一版本可直接得到已保存结果。可以参照下面的输入。

```json
{
  "roundId": "本轮生成的唯一 ID",
  "revision": 2,
  "observed": {"boss": ["A", "A", "B", null], "51job": ["A"]},
  "receipts": [
    {"platform":"boss","id":"A","wasNew":true},
    {"platform":"boss","id":"B","wasNew":false,"check":{"status":"already","reason":"本地已有正式投递记录"}},
    {"platform":"51job","id":"A","wasNew":true}
  ],
  "assessments": [
    {"platform":"boss","id":"A","status":"matched","reason":"知识库上线职责与简历经验匹配"}
  ],
  "override": {"locations":["东莞"],"platforms":["boss","51job"]}
}
```

- `observed` 是各平台实际浏览到的结果条目，初筛前收集，包括明显不符合的职位。相同岗位在不同关键词或结果位置重复出现时保留各次 ID。同一列表条目的再次读取、打开详情、更新公司信息或补录历史资料沿用原条目。暂时无法取得原生 ID 的条目填 `null`，核实后替换为实际 ID。只搜索到零条的平台可填空列表。
- 分批 `search-batch` 返回的 `receipts` 原样追加（包括 `cached`，统计会重验匹配结果），保留其中的 `check`，后续 `jobs-save` 详情补录的回执也可追加。`wasNew` 区分本轮新写入和已有岗位。历史已收录且尚未处理的岗位参与本轮筛选。
- `assessments` 是当前模型实际核对 JD、要求和简历后的逐岗结论。明确符合用 `matched`，关键信息不确定用 `review`，明确不符合用 `excluded`。`review` 可同时传 `reviewCategories` 分类列表，分类为「作息」「薪资」「学历」「地点与距离」「公司条件」「岗位匹配」「投递状态」「其他」，已有硬条件原因自动加入分类。详情页面若明确显示已有投递或沟通，保存对应凭据并用 `already` 和实际依据记录。尚未完成核对的岗位可省略。程序保留列表检查结果并以最终硬条件约束匹配。`override` 与本轮 `search-batch`、`jobs --input` 一致。

输出中的 `total` 为本轮总计，`platforms` 为各平台统计。`found = duplicates + unique + missingId`（按平台和原生岗位 ID 去重）。`unique = added + existing + unrecorded`，其中 `unrecorded` 是尚未确认本轮成功入库的职位。`initial` 汇总列表硬条件通过、待核实、排除、此前已处理和尚未初筛；`final` 汇总明确符合、待核实、排除、此前已处理和尚未评估，两组各自合计 `unique`。`already` 指前置检查或候选原页确认此前已有处理的岗位，`newMatched` 是最终符合中本轮新收录的数量，`exclusionReasons` 按每个已排除岗位的一条主要原因计数。

每次结束先给「本轮找岗统计」，即使为零也列核心数字。下面用模拟数据展示格式。

1. 实际搜到 60 条，重复 10 条，去重后 50 个，岗位 ID 待核实 0 条。
2. 本轮新收录 35 个，本地已有 15 个，入库待确认 0 个。
3. 此前已处理 12 个；其余岗位初筛通过 24 个、待核实 5 个、排除 9 个、尚未初筛 0 个。
4. 最终符合 18 个（新收录 12 个）、待核实 5 个、排除 15 个、此前已处理 12 个、尚未评估 0 个。

多平台时附各平台的搜到、重复、去重后、此前已处理、最终符合、待核实、排除和尚未评估数。待核实项同时列明其中按偏好允许投递的 `reviewAllowed` 数量。根据 `reviewCategories` 汇报有数据的待核实原因及数量，同一岗位有多个待核实项时会同时计入这些分类。列主要排除原因及各自数量，然后给候选编号和链接（只展示一部分时明确展示了几个）。部分完成或遇到平台验证时列实际查询范围与受阻原因。搜岗统计取本轮列表输入；本地全库试算用 `prefs-preview`。如果本轮还有投递动作，追加[本轮投递统计](#本轮投递统计)。

排除应基于当前岗位明确的不符合条件或实际职责。招聘主体未披露、同公司其他岗位已有处理记录时，保留当前岗位待核实并标注原因。同平台账号的已确认同一岗位动作才进入此前已处理。看板的当前岗位列表会把此前仅依据公司身份不明或同公司历史记录排除的岗位重新列为待核实，另有该岗位确认动作的列为此前已处理。

## 本轮投递统计

每次批量或单独投递都生成本轮唯一 `roundId`，按实际计划处理的岗位记录 `targets`。平台有选中但无计划投递岗位时可用空列表。执行前运行 `node scripts/jobs.mjs apply-report --input <本轮 JSON>` 保存计划，`revision` 从 1 开始。登记动作 ID 后及时以同一 ID 和递增版本保存累计目标与回执，结束时保存最终统计。输入格式如下。

```json
{
  "roundId": "本轮生成的唯一 ID",
  "revision": 2,
  "targets": {
    "51job": [{"id":"A","actionIds":[21]}],
    "boss": [
      {"id":"B","actionIds":[22,23]},
      {"id":"C","status":"already","reason":"当前岗位页已显示投递完成"},
      {"id":"D","status":"skipped","reason":"岗位已下架"},
      {"id":"E","status":"unprocessed","reason":"本轮尚未处理"}
    ],
    "liepin": []
  }
}
```

- 对准备投递的岗位，保留这次 `reserve` 返回 `proceed:true` 的动作 ID，并按 `finish` 核实。对实际在本轮新开聊和发出简历的记录，用 `history-save` 保存并取返回的 `receipts` 中对应动作 ID，填写可核实的 `jobId` 关联。将同平台同岗位的各次实际动作 ID 加到该目标，包括确认失败或仍待核实的尝试。
- 已在页面核实此前投递或此前处理过而本轮跳过时，填 `already` 和依据。此前待核实或本轮提交仍不明时填 `pending`；明确失败填 `failed`；确定跳过填 `skipped`；尚未处理填 `unprocessed`。旧的投递、开聊及补录历史凭据用于说明已有记录，`actionIds` 收集本轮实际执行的动作。
- 报告从 SQLite 读取动作的最新确认结果。正式投递、会话发简历是已发简历的两种途径，同一岗位有两种成功回执时计为一个正式投递成功。只有发信或开聊确认时归为仅沟通；提交结果仍不明时列待核实。`total.sent` 等于 `applied + resumeSent`。各岗位的已发简历、仅沟通、此前已处理、待核实、失败、跳过和未处理结果合计 `planned`。

**投递结束必报各平台和合计**，即使只有一个平台或结果为零。下面用模拟数据展示。

| 平台 | 计划投递 | 已发简历 | 仅沟通 | 此前已处理 | 待核实 | 失败 | 跳过 | 未处理 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| BOSS直聘 | 10 | 6 | 2 | 1 | 1 | 0 | 0 | 0 |
| 前程无忧 | 6 | 4 | 0 | 1 | 0 | 1 | 0 | 0 |
| 猎聘 | 2 | 0 | 0 | 0 | 0 | 0 | 1 | 1 |
| **合计** | **18** | **10** | **2** | **2** | **1** | **1** | **1** | **1** |

简短说明正式投递和会话发简历的数量、需进一步处理的岗位及原因（见 `attention`），附已有链接。如果投递前进行了搜岗，先展示本轮找岗统计，再展示投递表。仅投用户选中的岗位时，计划投递数按本轮实际选中范围计算。

看板「今天」以北京时间首次保存日汇总 `round_reports` 中的全部本日批次。不同轮次中重复出现的同平台岗位累计到重复数，唯一岗位取最近一次找岗核对的筛选结论，曾于当天新入库的岗位计为当天新增。当天已评为符合、之后因已有处理被跳过的岗位，保留当天实际匹配结论。同日多个投递批次的相同岗位合并动作回执，已发简历的确认优先。后续 `finish` 或历史核实可刷新待核实结果。今日已有的正式投递、会话发简历和主动开聊也按真实发生日期纳入，今天登记的正式投递待核实及失败有对应数量。看板用一张平台总览展示搜到、符合条件、待核实、已排除、已发简历、仅沟通和待处理。此前已处理有数量时在搜到项下提示，尚未评估有数量时在待核实项下提示，两者可点击进入明细。待处理包含待核实、失败和尚未处理的投递目标。找岗统计从已保存批次计算，详细计数由本轮统计提供。

## 匹配分析

用当前模型结合 JD 和已确认的简历事实，对进入候选的岗位调用 `match-save`。输入为数组，例如

```json
[{"platform":"boss","id":"岗位ID","resumeId":"当前简历ID","role":"AI 应用","level":"high","strengths":["有知识库部署经验"],"gaps":["需确认出差频率"],"reason":"岗位要求内部知识库上线，简历中有同类项目。","advice":"优先考虑"}]
```

`level` 可取 `high`、`medium`、`low`、`review`（岗位匹配信息仍待核实，可传 `reviewCategories`）。只记录可以说明的依据，缺少优势可传空列表。专项核实已有岗位时用 `match-save` 保存当前结论，匹配低归入已排除，明确匹配且硬条件通过归入符合条件，仍有未知条件归入待核实。简历、职责或关键偏好变化后检查 `matchStale`，过期结果重新评估。匹配度不覆盖硬条件或用户授权范围。岗位页明确显示有效性时，在 `jobs-save` 传入 `availability`，含 `status`（`open`、`closed`、`unknown`）、`checkedAt` 与 `evidence`。核实下架时更新有效性并保留历史动作。详情、公司资料和坐标分别记录核对时间。

临时改了岗位方向或文字条件时，用当前模型当轮核对并展示，`match-save` 用于按长期方向和文字条件核实的结果。按 `screen.status` 区分通过初筛、待核实和排除。候选给连续编号，附岗位、公司、薪资、工作地点、原链接和一条实际匹配依据。用户说「看第 2 个」时沿用刚展示的编号。有硬条件待核实的候选按 `screen.reasons` 标注，已排除的岗位只在用户需要时列明。数量不足时，用本轮观察到的岗位说明主要排除原因和待核实项。可核实的离家直线距离有助于选择时一并展示。

## 备份与恢复

运行 `node scripts/jobs.mjs backup`。数据库快照和引用的简历原件保存在本机数据目录的 `backups/<id>/`，包含个人信息和已保存的授权。用 `backups` 列出备份，不把备份放进 Git。用户确认要恢复指定时间点后，用 `restore --input` 传 `{"id":"备份ID","confirm":true}`。恢复会替换该数据目录的现有记录、偏好和授权。先校验数据库和附件，自动备份现有数据后在事务里恢复。恢复后重新读档案并说明恢复的授权范围。

## 本地看板

用 `doctor --local` 返回的 `dashboard.path` 定位看板目录。若 `dashboard.status` 为 `needs_install`，按 Skill「唤醒即检查」的看板范围征得同意后安装并复查。进入看板目录运行 `node start.mjs --summary`。命令读取本地数据库，输出看板网址和按平台统计的 JSON。Windows 可双击项目根目录下的「打开投递看板.cmd」，macOS 用「打开投递看板.command」。`node update.mjs --summary` 可刷新本地静态快照 `dashboard/index.html`，页面源码保存在 `dashboard/index.template.html`。需要指定数据目录时追加 `--data-dir`。

「自动求职」`#automation` 在「计划设置」选模式、平台和任务，预览后保存。在「操作间隔」调整秒数、查看每日用量。「最近运行」默认显示 3 次，可查看最近 10 次。点任意任务展开该次运行日志、平台结果与用量。运行中的任务会实时更新，回看历史不会触发任务。「今天」显示下一次执行和仍需处理的问题。静态快照没有调度功能。恢复数据库备份后看板计划保持暂停。

`savedJobs` 是该平台收录的岗位数。`resumesSent` 计入已确认正式投递或在会话里实际发出简历的岗位。同一条本地进展同时有两种已确认动作时只计一次。`contactOnly` 统计只开聊的记录。`stages` 汇总所有跟踪岗位或会话的四个主状态及进展待核实。`readWithoutReply` 是独立标记，可与主状态重叠。`pendingApplications` 单列结果待核实的正式投递，`lastCheckedAt` 是平台下最近一次已记录的状态核对时间，使用北京时间展示。

回复时优先给各平台的简表和刷新后的看板链接。看板可按平台、城市、状态和动作筛选，岗位明细可查看原链接和操作凭据。用户在聊天中指定平台或单项状态时，可用 `pipeline` 查询明细。查最新平台进展时使用「帮我查进展」入口。

看板按「今天 → 机会池 → 投递与沟通 → 面试与 Offer → 已结束 → 复盘」排列。「简历」和「偏好」在右上角分别打开。刷新只重读本机记录，平台新消息仍需单独同步。

- 「今天」按平台显示当天已记录的找岗和投递统计及合计，并汇总当天面试、HR 来信、待确认进展、可跟进的岗位、待决定的 Offer 和今日新匹配。点击平台进入当天去重后的搜岗名单，点击符合、待核实、已排除等数字可查看对应岗位和原因。已发简历、仅沟通和待处理数字按当天投递记录日期查询。「全部岗位」支持按投递结果筛选未发简历的岗位。点待办可查看对应的机会。首次使用时可先添加简历和设置偏好。
- 「机会池」`#jobs` 分可投递、已开聊、核对记录、待评估。「已结束」`#ended` 可按结束原因回查。打开明确拒绝的记录可标为待澄清，核实新的进展后自动更新。
- 「全部岗位」`#catalog` 可按今天、昨天、指定日期区间、平台、城市、筛选和投递结果查看岗位。搜岗日期取已保存的搜索批次日期，包含当天新收录和再次搜到的岗位。同一天多轮结果按平台和岗位 ID 去重，保留当天最后一次筛选结论；跨日期查询同一岗位展示最后选中日期的结论，并标明实际投递时间和未投递原因。没有历史找岗批次的旧岗位可在全部日期的本地名单查看。可收藏、切换到地图 `#nearby` 按距离查看。「登记已投」只补记本人已完成的投递，不会向平台发送简历。
- 「投递与沟通」`#records` 按待我回复、等 HR 回复、可跟进、沟通中、待澄清、提交待确认和进展待查分类。可在岗位下看聊天、标记已处理、结束沟通或约面试。「聊天目录」中的未关联来信可补关联到同平台、同账号的投递。标记处理只更新本地待办。「全部明细」保留筛选、未回复归档及操作历史。
- 「面试与 Offer」`#interviews` 按待面试、等结果、Offer 和已结束分类。点「添加面试」手动录入，或按平台勾选同一公司、岗位和城市的投递。已有面试可再「关联投递」。各平台的投递和聊天独立保留，普通投递跟进随之停止。每轮单独记录日期、时间、方式、地点和备注。可安排下一轮、登记 Offer、接受和确认入职。登记「面试未通过」「我已拒绝」后，后续找工作按公司名或已核实的全称跨平台跳过。结果可以在「已结束」中更正。
- 「复盘」`#analysis` 汇总已投、面试记录、已进入面试及待面试的公司数，按本地公司名称去重并分平台展示，未关联平台的手动面试单列。转化漏斗以已发简历的机会为单位，同一面试关联多份投递时转化只计一次。投递趋势按北京时间统计近 7、14 或 30 天已确认的正式投递和会话发简历次数，同一岗位的两次动作分开计数。可按平台、月薪下限、岗位方向和工作区域比较回复率或当前邀约率。

在「机会池 → 地图」里，可以直接在地图上选好住址，按直线公里数查看带平台坐标的岗位。高德街道底图和地图选点无需 Key，缩小时相近的地点聚合。页面标明坐标来源。住址、岗位坐标和位置缓存均存于本机数据库。地点优先使用已确认的手动标记，其次使用招聘平台给出的坐标，再使用地址定位缓存。需要按地址查找住址或批量定位剩余岗位时，可在「地址定位设置」保存高德 Web 服务 Key。缺坐标的地点可手动标记。

## 偏好与档案

`prefs-preview` 可传 `{"monthlyMinCny":12000}`，比较 `before` 和 `after`。每组 `total` 是所选平台的本地岗位数，等于 `eligible`（通过）、`review`（待核实）和 `excluded`（排除）之和。`untracked` 是通过初筛且无同平台同岗位进展的子集。`exclusions` 按每个已排除岗位的首条原因计数。网页「求职偏好」显示已保存条件或本次试算的条件。点击「仅本次筛选」在当前页面试用，收藏可单独保存。「保存为长期偏好」供后续对话读取。

`resume-versions` 默认列出名称、日期和当前标记，传 `{"id":"旧版ID"}` 预览正文和要点。用户核对并确认后，给 `resume-restore` 传 `{"id":"旧版ID","currentId":"预览时的当前ID","confirm":true}`。仅切换当前引用，保留各版本与既有投递记录。投递前读取当前版本，旧聊天缓存的简历 ID 可能已经失效。

旧版本只有原件和要点时，可在「历史版本」下载原件核对。恢复为当前版本后，可用「提取 PDF 正文」补齐。只有要点时，允许把要点加到草稿中再预览、保存，保留当前简历正文。

「我的简历」使用 [简历页](http://127.0.0.1:47680/#resume)，兼容旧链接 `#profile`。直接在简历上输入，使用工具栏调整段落样式、列表、分页和排版。手机上默认适应屏幕，可在「排版」中切换为 A4 纸张宽度。通过「匹配要点」编辑求职助手使用的事实。支持导入 UTF-8 文本、Markdown 和可提取文字的 PDF，导入后需核对正文。导出 PDF 会按当前草稿生成 A4 文件，不含匹配要点，不会保存版本或替换附件。保存时先确认，正文与段落格式、主题色、字号、行距一起保存在本地版本中。可以从「历史版本」恢复旧版，或从「更多简历操作」下载保留的原件。

「求职偏好」使用 [偏好页](http://127.0.0.1:47680/#preferences)，默认展示整体偏好，点击任一分组的「修改」可直接编辑该组，也可使用 [编辑页](http://127.0.0.1:47680/#preferences-edit)。住址通过「找岗位 → 地图」修改。只有本机服务支持读取和保存，离线 HTML 不包含档案。两页各自保存，临时切换页面保留编辑中的草稿，刷新或关闭后会丢失未保存的内容。网页和聊天修改不同的偏好字段会合并，同时修改同一字段时先提示冲突。

本地改动不会同步改写招聘网站简历或原始附件。档案中 `fileOutdated: true` 表示网页修改过正文，旧原件仅供下载核对。要用附件投递，先让用户提供对应新版文件，按流程核对后再归档。使用招聘平台在线简历时仍要核对实际版本。网页修改偏好不会新增、扩大或撤销授权。

示例偏好为 `{"locations":["东莞"],"roles":["AI 应用实施","运维"],"monthlyMinCny":10000,"monthlyMaxCny":20000,"schedule":{"accepted":["double_weekend","five_and_half"],"preferred":"double_weekend"},"platforms":["51job"],"required":[],"preferred":[]}`。地点写统一城市名，也可以填写「远程」或「不限」。其他必须和优先条件放 `required` 和 `preferred`，由当前模型核对。

`monthlyMinCny` 和 `monthlyMaxCny` 分别记录期望月薪下限和上限，单位为人民币元。设范围时至少填一项正整数，留空的一侧用 `null`，下限须小于或等于上限。两项均为 `null` 表示待定，`monthlyMinCny: 0` 加 `monthlyMaxCny: null` 表示明确不限。例如设 10–20K 时，岗位公布 6–12K、8–10K、18–25K 均通过薪资筛选，8–9K 或起点 22K 排除。使用平台原薪资标签核实区间，面议、月薪起点不明的岗位列为待核实。历史搜索报告按已存薪资范围及当前薪资偏好修正旧的薪资下限判断，原始搜索记录保存在数据库中。用 `prefs-save` 保存，单轮可通过 `jobs --input` 和投递的 `override` 覆盖。

`schedule.accepted` 可以多选 `double_weekend`（双休）、`five_and_half`（5.5 天）、`alternating`（大小周）、`single_day`（单休）和 `rotating`（轮休或排班）。空列表为不限。`schedule.preferred` 可填其中一项或 `null`，用于排序。有可接受范围时从已选项内选首选。旧的双休设置在读取时转换为对应的作息偏好。

`educationMax` 保存用户允许的最高岗位学历门槛。`{"educationMax":"bachelor"}` 表示接受最低要求为本科及以下的岗位，包含「本科及以上」。从低到高用 `middle_school`（初中）、`high_school`（高中或同等学历）、`associate`（大专）、`bachelor`（本科）、`master`（硕士）、`doctorate`（博士）。`any` 表示明确不限，`null` 表示未设置。长期设置用 `prefs-save`，本轮条件可用 `jobs --input` 和投递的 `override`。

`companySize` 支持多选公司规模，例如 `{"mode":"require","bands":["20-99","100-499"]}`。可选值为 `0-20`、`20-99`、`100-499`、`500-999`、`1000-9999` 和 `10000+`。`mode` 取 `prefer`、`require` 或 `any`，对应优先、必须和明确不限。未设置用 `null`。硬筛要求平台标注区间完整落在所选范围的并集内，相邻区间合并。部分重叠或人数未披露时标记待核实。原有的 `minEmployees`、`maxEmployees` 自定义范围仍可读取，例如 `{"mode":"prefer","minEmployees":100,"maxEmployees":500}`。行业、公司性质和是否接受外包等可用现有的 `required` 与 `preferred`。

`allowReviewCategories` 是允许投递的待核实条件列表，例如 `{"allowReviewCategories":["作息","公司条件"]}`。可选作息、公司条件、学历、薪资、地点与距离、岗位匹配、其他，未选用空列表。全部未知分类被选中时 `reviewAllowed` 为真，仍保持待核实状态及原因。`search-batch` 的 `check` 返回列表初筛的分类和允许情况，`jobs` 的 `screen.applicationAllowed` 表示当前硬筛允许，`applicationCheck` 结合已存简历匹配。`search-report` 的 `reviewAllowed` 和各平台 `reviewAllowedIds` 汇报本轮允许待核实投递的实际岗位。`reserve` 核对当前硬条件、已存匹配和本轮记录，确认允许后记 `acceptedReviewCategories`，投递状态待确认需实际核实。旧持续代投授权未记录此字段时采用当前偏好，明确授权范围仍共同检查。`prefs-preview` 的 `reviewAllowed`、`reviewAllowedUntracked` 表示初筛待核实岗位中条件允许的数量和未跟踪子集。可在网页 `#preferences-overview` 预览整体偏好，`#jobs` 的待核实列表可切换允许投递与仍需核实。

简历示例为 `{"label":"AI 应用实施 v1","content":"项目经历\n负责内部知识库的 Linux 部署与上线试用。","facts":["负责内部知识库的 Linux 部署"]}`。`content` 保存用户确认的简历正文，`facts` 保存用于匹配和写文案的已确认事实。上传文件时可同时传 `file`，原件会归档到 `resumes/`。确认正文后再保存。PDF 和在线简历都写入可编辑的正文，名称按求职方向或版本填写。联系方式保留于原件或平台资料，登录凭据留在浏览器。

`resume-save` 成功后，新聊天也用刚确认的当前简历。已有多份档案且尚未选定当前简历时，默认读最近保存的完整简历。历史投递保留原先所用的简历 ID。

## 岗位和公司资料

每条岗位包含 `platform`、平台原生 `id`、`title`、`company`、`url`（职位原文链接）、`description`、`location`（同偏好城市命名）、`salaryLabel`（招聘方薪资原文）、`monthlyMinCny`、`workSchedule`（岗位明示的作息，取上述五种之一或 `unknown`）和可选的 `workScheduleEvidence`（招聘方标注的作息原文）。`address` 是岗位实际工作地址列表，按网页标注保存，多个地点逐项填入。单条地址文本写入时也会转成列表。岗位原文随记录保存。旧岗位仍可读取，明确的 JD 表述（如五天八小时工作制、每周工作五天、隔周双休）或原双休标记会参与当前筛选。没有详情、详情未标明作息、有冲突三种情况在明细中分别提示。历史搜岗统计保留当时的筛选记录，旧薪资下限判断按上述区间规则修正显示。

`workplaceCoordinates` 记录招聘平台给出的工作地点坐标。传入列表，每项包含 `address`（对应 `address` 里的工作地址）、数值 `lat` 和 `lng`、原始 `crs`（`gcj02`、`bd09` 或 `wgs84`）和 `sourceUrl`（核对过的职位详情，省略时使用 `url`）。只有一个明确工作地址或岗位只披露地图点时，坐标项中的 `address` 可以省略。补录旧岗位可只传 `platform`、`id` 与坐标；原工作地址或城市变更时，已不适用的旧点随之清理。看板统一用 WGS84 计算直线距离，展示到高德底图时转换为 GCJ-02。

可在 `education` 里同时保存最低学历和原文，例如 `{"minimum":"bachelor","label":"本科及以上"}`。读取「大专或本科」时用最低允许的 `associate`。页面明确不限，或仅写「本科优先」且没有硬性最低要求时，`minimum` 用 `any`，并保留原文。学历未标注时用 `null`，有原文但门槛不清时保留 `label` 并将 `minimum` 置为 `null`。设了上限后，学历超过上限的岗位会被排除，未知学历列为待核实。

公司资料可另存 `companySize`、`industry` 和 `companyType`。岗位的 `companySize` 只填网页标注的范围，例如 `{"minEmployees":50,"maxEmployees":149}`。明确「500 人及以上」时只填下限，未披露填 `null`。筛选结果的 `companySizeFit` 为匹配 `match`、范围外 `outside`、部分重叠 `partial`、未知 `unknown` 或未启用规则 `null`。

其余公司字段放在 `companyProfile`，与岗位一起保存在本地数据库。

| 内容 | 字段 |
|---|---|
| 公司身份与公开页面 | `id` 为平台公司 ID，`legalName` 为页面标明的公司全称，`url` 为平台公司主页，`website` 为公司官网 |
| 公司地址 | `officeAddress` 为公司页面标注的办公地址，`registeredAddress` 为明确标注的注册地址 |
| 经营和工商资料 | `foundedOn`、`registeredOn`、`registeredCapital`、`fundingStage`、`businessScope`、`description` |
| 可核对来源 | `sourceUrls` 为实际读取过并提供了资料的页面链接 |

`jobs-save` 可用平台和岗位 ID 补录已有记录。省略的字段沿用旧记录，新增公司资料按字段合并。来源链接累积去重。新旧记录都有平台公司 ID 时按 ID 核对招聘主体，其余按公司名核对。字段未披露时显示未知。查询已保存的地址与公司资料可用 `jobs --job <ID>`。

## 招呼文案

读取 `profile.preferences.greeting`。长期设置用 `prefs-save`，例如 `{"greeting":{"style":"custom","template":"我做过{项目}，{成果}。想聊聊{岗位}。"}}`。也可以写纯文本。切回预设时只传 `style` 会保留自定义内容。看板的「偏好 → 招呼文案」可以选类型、插入变量和预览。网页演示只用虚构资料。

| 类型 | 选择依据 |
|---|---|
| `project` 项目成果（默认） | 有直接相关的结果，写谁受益、发生了什么变化 |
| `problem` 解决难题 | 岗位写明难点，先点出需求，再给出做过的解决办法 |
| `industry` 同行经验 | 做过同类业务，说明场景和结果 |
| `portfolio` 作品引导 | 简历中有可查阅的项目或作品，指出值得打开看的部分 |
| `custom` 自定义 | 沿用用户原文，按需替换公司、岗位、需求、场景、项目、成果这六种变量 |

用当前模型从 JD 提取一个具体需求，从确认过的简历中挑一项相关成果。用 `greeting-draft --input` 传入如 `{"platform":"boss","jobId":"岗位ID","values":{"项目":"维修知识库","成果":"工程师输入故障码就能查到维修步骤"}}`。公司、岗位从已存岗位读取。仅本次换类型可在输入里加 `"greeting":{"style":"problem"}` 并补充 `values.需求`。返回 `missing` 非空时先补可靠事实或改写，不能发送占位符或演示数据。

预设可润色成一两句，优先把最吸引人的成果放在第一句。确认信息和发送授权后，首次招呼的 `reserve` 传 `jobId`、实际 `text` 和草稿返回的 `greetingStyle`，自动记录对应的 `variant`。效果分析比较有凭据的回信，不能据此推断 HR 点开过简历。

## 会话

只补单条双方消息时可用 `messages-save`，每条带 `platform`、`account`、`threadId`、`id`、`direction`（`incoming` 或 `outgoing`）和 `text`。可核实时另存 `sentAt`（带时区的 ISO 时间）、`read`、`jobId` 及会话直达链接 `threadUrl`。有原始时间文字时可存 `dateLabel`，勿把核对时间当发信时间。

同步双方历史优先用 `chat-save`，每个会话一次，按页面从早到晚传到当前末条。示意输入如下。

```json
{"platform":"boss","account":"主账号","threadId":"会话ID","company":"示例科技","recruiter":"张老师","title":"应用开发","coverage":"visible","messages":[
  {"id":"m1","direction":"outgoing","text":"我做过维修知识库，工程师输入故障码就能查到维修步骤。","read":true},
  {"id":"m2","direction":"incoming","text":"能介绍一下这个项目吗？","dateLabel":"昨天 10:20"},
  {"id":"m3","direction":"system","text":"对方请求简历"}
]}
```

1. 有平台稳定消息 ID 时优先使用，核实确为原生 ID 时可加 `nativeIds:true`。否则需要可重复推导的标识，不能只靠文本去重。同平台、账号和会话内重复保存同一 ID 会补充信息。已关联岗位和链接可放在会话顶层。
2. `visible` 表示已读完页面当前可见历史。存在断档、未识别卡片或只能读取末尾时用 `partial`。只向前补更早的一页时传 `coverage:"earlier"` 和 `beforeId`（本地原最早一条的 ID）。缺少确切时间时按核实的消息顺序展示。系统提示只供查阅。
3. 查目录用 `chats --platform boss --company 公司名`，再按 `--platform`、`--account` 和 `--thread` 读指定会话。用户只看我方消息时筛 `outgoing`。本机看板网址加 `#chats` 可搜索公司、岗位或 HR，筛选我发过、HR 来信、本地待查看、未关联和部分记录。进入会话可选「只看我发的」。仅有已核实的发信凭据时单独标注，草稿和待核实的发送不会当成已发。

`messages-save` 返回 `incomingAdded`，表示本次首次入库的 HR 来信数。用网页时间判断消息何时发出。

## 求职历史

`history-save` 输入为记录数组。正式投递使用 `kind: "apply"`（可省略）和 `jobId`，能关联会话时补 `threadId`。主动开聊使用 `kind: "contact"`、`threadId` 和经页面核实的 `initiatedByUser: true`。会话中确实发出了简历时，用 `kind: "resume_sent"` 和 `threadId` 保存该会话最近一次有凭据的发送动作。每条都带 `platform`、`account` 和动作 `evidence`。可选字段有 `company`、`title` 和招聘方的显示名 `recruiter`。会话动作能对应岗位时另填 `jobId`。

用 `jobUrl`、`companyUrl`、`threadUrl` 保存岗位原文、公司主页、原会话的 HTTP 或 HTTPS 直达链接。用 `sourceUrl` 保存核对该记录的页面，例如「我的投递」。仅填实际观察到的链接。`history` 也会从对应岗位快照、同一岗位记录或同一会话已存消息中读取已关联的链接。

`eventDate` 是动作实际发生的北京时间日期，格式为 `YYYY-MM-DD`，未知时省略或填 `null`。有确切时间时填带时区的 ISO 时间 `eventAt`，程序由此计算北京时间日期。平台显示的日期时间原样存进 `dateLabel`。查询结果里的 `recordedAt` 是首次入库时间。按平台和账号，同一岗位的投递以及同一会话内的同类动作重复同步时合并，保留已有的确切日期与关联简历版本。

核实对应动作后的回信时，可保存 `replyCheck`，包括结果 `status`（确认为等待回复时填 `waiting`，确认有回复时填 `replied`）、带时区的核对时间 `checkedAt` 和核对凭据 `evidence`。已回且有准确回复时间时可填 `replyAt`。有新发送动作时使用其实际发生时间并重新核对。

`progress` 按会话或已关联的岗位计算每个动作的状态。确认后续收到招聘方消息为已回复（`replied`），有核对凭据且当时尚无回复为待回复（`waiting`），其余为待核实（`unchecked`）。只有日期且两件事发生在同一天时，由会话顺序或平台证据核实。结果还提供可核实的最近一次我方发送时间 `lastOutboundAt`，用于用户选定的后续时间筛选。

## 当前求职进展

`progress-save` 输入记录数组，每条带 `platform`、`account`、`jobId` 或 `threadId`、带时区的 `checkedAt` 和实际 `evidence`。已核实两者关联时一并传入 `jobId` 和 `threadId`。可补 `company`、`title`、`recruiter` 和已观察到的原链接。

| 字段 | 各值的含义 |
|---|---|
| `stage` | `waiting` 为待 HR 回复，`talking` 为沟通中，`interview` 为面试邀约，`rejected` 为明确拒绝 |
| `readWithoutReply` | `true` 为核实已读且无后续回复，`false` 为已知未读或已有后续回复，`null` 为当前读况未知 |

每次可写一个或两个字段。省略的字段沿用已存值。主状态和已读标记分别保存最新核对时间与证据。例如同一会话可同时为 `stage: "interview"` 和 `readWithoutReply: true`。初次确认正式投递时会建立待 HR 回复状态，已有明确进展时沿用当前进展。`pipeline` 将同平台账号下关联到同一岗位的动作和会话合并展示，包含实际已投、已发简历和已开聊标志。旧记录可从已有回信凭据推得待回或沟通中。`stage: null` 显示待核实，待核实的提交另用 `actions` 查询。

## 动作登记

投递登记例为 `{"kind":"apply","platform":"51job","account":"主账号","jobId":"平台岗位 ID","resumeId":"resume-save 返回的 ID","authorization":"selected"}`。提交已归档原件时，传 `resumeMethod: "file"`。平台使用在线简历时，传 `resumeMethod: "online"` 和当前账号中实际选用的 `onlineResumeVersion`。在线版本随投递动作保存。持续代投用 `standing`，另传 `matchedRole`（已授权的方向原文）和 `matchEvidence`（关键职责和对应的简历事实）。本轮有临时条件时，在 `override` 传入与 `jobs --input` 相同的覆盖值。该岗位在本轮匹配的方向名称与授权方向不同时，另填 `currentRole`。当前条件与已授权范围都要满足，其他语义条件由模型检查。上限以中国当地日期计算该账号的持续代投次数。

持续代投授权示例为 `{"platform":"51job","account":"主账号","enabled":true,"maxPerDay":3}`。用户只授权部分岗位时另传实际获准的 `scope`。

发信登记例为 `{"kind":"message","platform":"51job","account":"主账号","threadId":"会话 ID","operation":"follow-up:上次发信 ID","authorization":"selected","text":"获准发送的具体内容"}`。有会话直达链接时另填 `threadUrl`。同一回复或跟进在重试时使用原操作标识。例如回复以对应来信 ID 为锚，已读跟进以上一条发信 ID 为锚。

账号自动回复授权示例为 `{"kind":"reply","platform":"boss","account":"主账号","enabled":true}`。单纯查进展只同步。本轮明确要求按授权处理来信时，可对已覆盖账号的最新未回复来信用 `authorization: "standing"`。先同步可见消息，再以 `reply:<来信 ID>` 登记。三种发送动作独立授权。

自动跟进授权示例为 `{"kind":"followup","platform":"boss","account":"主账号","enabled":true}`。使用 `authorization:"standing"` 和 `operation:"follow-up:<最后一条我方消息 ID>"`，仅限已满足长期跟进间隔和次数的会话，需先在线核对末条消息。仅授权本轮或指定会话时用 `selected`。

拿到 `proceed: true` 后执行一次。随后用 `finish` 写 `id`、`status`、`evidence`。平台确认使用 `verified`，平台明确拒绝或已确知未提交使用 `failed`，结果仍不明确使用 `pending`。确认投递后，有可核实日期或时间时可写 `eventDate`、`eventAt` 和 `dateLabel`。核实时用原动作 ID，历史同步可证实原投递并保留原简历版本。
