# 沟通与进展

- **查进展**。按[会话同步](browser.md#会话同步回复和跟进)执行。优先核对待确认动作、最新来信和已有会话但简历发送情况未明的岗位。BOSS 同步[面试清单](browser.md#同步-boss-面试安排)，看板任务按本轮范围处理。展示 `pipeline` 与 `inbox`，普通致谢无需回复。仅查本地时读取已有会话和面试记录，标明核对时间。
- **查看或补采聊天**。先用 `chats` 查本地，按需附看板 `#chats` 链接。明确要求同步旧消息时才[补采](browser.md#补采聊天记录)，区分新入库、平台未读和本地待查看。正式投递历史按[求职记录同步](browser.md#求职记录同步)处理。
- **跟进或回复**。跟进先查 `followups`，默认至少间隔 3 天且已成功跟进少于 2 次。按本轮范围编号，列出依据，结合前文和真实项目成果写一两句。历史、进展和起草任务都不发信。明确要求发送时再读[发送前核对](application.md#发送前核对)。

## 保留未发消息

拟好回复、跟进或澄清文案后，填入网页前先用 `draft-save` 保存。示例输入如下。

```json
{"platform":"boss","account":"主账号","threadId":"原会话ID","operation":"reply:最新来信ID","text":"实际拟写的完整文案","reason":"待核对最新来信"}
```

同一账号、会话、操作及原文再次保存会更新原因。已授权且核对通过时直接登记发送，无需等确认。仅能恢复已保存在本机的文案。预占失败自动保存原因，未登记或无法填入时用相同原文更新具体阻塞。已登记用原动作 `finish` 记录原因，确认未点击才记 failed，结果不明保留 pending。浏览器输入框即使清空也保留本地原文。用 `drafts` 或看板「聊天记录 → 未发送及待核实草稿」查看。已核实的同文案转入发送记录，其他草稿独立保留。旧草稿只供参考，重用前重新核对最新消息和授权。半自动建议过期后仍可查看原文。

## 岗位生命周期

按平台和原生岗位 ID 回查本地记录，用户操作和回执按账号隔离。一个岗位有一个主状态。作息等条件缺项、收藏、已读标记和历史筛选结论是附加信息。

- **投递与沟通**。正式投递或会话发出简历后跟踪回执、来信和跟进。回执不明先核实。查进展时结合完整上下文和最新消息判断，收到简历的确认用 waiting，有实质交流用 talking，HR 提问保留待回复，有时间安排或明确邀请用 interview，明确拒绝当前岗位用 rejected。用 progress-save 保存已核实的阶段和依据。疑问、可能的误会先保留沟通，在待办中说明待澄清内容。用户手动标注 clarifying 时保留拒绝依据，仅有新进展才更新。普通致谢无需回复。
- **面试与 Offer**。面试、等结果、录用、待入职优先展示面试记录。有明确结果再更新。**已结束**包括明确拒绝、归档、结束的面试、已下架且无在途流程、明确筛选排除。归档后出现新来信要重新判断，有继续沟通的明确凭据时更新阶段。

## 摘要和跟进

摘要中 `generatedAt` 是本地统计时间，`latest` 是各平台最近一次单条进展或消息核对时间，`syncs` 另记各范围的检查结果。不能把某个会话刚核对过说成整个平台已同步。今日按北京时间。`newEligible` 是初筛数，`newMatched` 是其中已用当前简历确认的中高匹配数。历史补录不会算作新机会。

`inbox` 列出末条为 HR 来信且尚未处理的会话，含尚未关联投递的 `messageOnly`。逐条核对原会话和实际意图，平台通知与无需答复的客套话可用 `thread-save` 标记。传 `platform`、`account`、`threadId` 和下列字段之一。

1. `stopped: true` 暂停该会话跟进与持续自动回复，`false` 恢复。
2. `handledId` 标记最新来信已处理，`null` 撤销。下一条来信单独判断。
3. `needsReply` 为布尔值或 `null`，同时提供本次核对的 `checkedAt` 和 `evidence`。仅对当时末条消息生效。

取消本地面试和通知 HR 分别记录。未发送时应保留通知待办，不能因为取消面试就把来信标为已处理。对于已取消的面试，若 `pipeline` 对应行的 `replyAfterCancellation` 为真，用户手动指定时可带原 `jobId` 和 `threadId` 回复唯一关联的最新 HR 来信。自动任务仍查 `needsReply`。先核实用户是否已自行发送，收到可靠回执才报告已通知。

`pipeline` 保留平台核实的 `stage`，展示与筛选使用 `currentStage`。平台进展有 `waiting`、`talking`、`interview`、`rejected`，待核实为 `unknown`。登记面试后停止常规跟进，按面试进展筛选可用 `scheduled`、`interviewing`、`awaiting_result`、`passed`、`offer`、`accepted`、`onboarded`、`interview_failed`、`declined`、`cancelled`、`expired` 和 `needs_review`。同步平台状态时仍只写平台核实的进展。

`interviews [--platform boss]` 读取本地面试和平台场次。`boss-interviews-save --input file.json` 保存已核实的面试列表，输入为 `{"account":"已核对账号","checkedAt":"带时区的 ISO 时间","sourceUrl":"https://www.zhipin.com/web/geek/recommend?tab=3&page=1","rows":[...]}`，其中 `rows` 来自 `readBossInterviewPage`，保存岗位 ID、原链接、公司、岗位、日期时间、地点、方式、招聘联系人、平台 `status`（`arranged`、`cancelled`、`expired`）及 `evidence`。可选 `chatAssessments` 使用相同岗位和场次的已存消息 ID 作为核对依据。旧面试的手动状态和不同日期保留，平台证据在 `platformAppointments` 中显示。仅有面试安排不会生成投递或发简历历史。详见[同步 BOSS 面试安排](browser.md#同步-boss-面试安排)。

`lastInboundAt`、`lastOutboundAt`、`lastSyncAt` 分别是可核实的来信、发信和核对时间。`followupCount` 只统计已确认的 `follow-up:` 动作。`followupReason` 给出跳过原因。`followups --input` 可传 `{"followupDays":3,"maxFollowups":2}` 覆盖本轮间隔与次数上限，按完整 24 小时计。长期值用 `prefs-save`。跟进时把相同覆盖值传给 `reserve.override`。每次用最新我方消息 ID 生成 `follow-up:<ID>`，收到回信先处理来信。

`pipeline --stage unanswered` 查看长期未回复的岗位。按长期偏好跟进满次数后，再等一个完整间隔仍无回复才归档。次数或间隔设为零时关闭自动归档。同步到新回复后恢复。归档只影响该岗位，公司其他岗位仍可参与筛选。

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
