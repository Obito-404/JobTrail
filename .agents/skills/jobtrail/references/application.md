# 投递与开聊

## 手动搜岗后的投递方式

手动搜岗或投递先读 `profile --brief` 的 `preferences` 和 `manualApply`。**本轮指令优先**。只看就不投。明确要求投指定岗位或「这批符合条件的直接投」时，按本轮范围逐项用 `authorization:"selected"`，无需再次确认。临时放宽的条件只写入 `override`。授权范围以外的事项集中列出。

仅在用户主动发起搜岗且未另行指定投递范围时，按「偏好 → 手动搜岗后」执行。查进展、看收藏、打开看板和试算偏好都不触发投递。

| 看板选项 | `manualApply.mode` | 如何处理 |
|---|---|---|
| 只筛选，不投递 | `skip` 或兼容值 `ask` | 只列候选与依据。`skip` 不追问是否投递。 |
| 符合条件直接投 | `direct` | 有 `manualApply.pausedReason` 或 `manualApply.platforms` 为空时，只列候选并说明原因。否则仅在本轮范围与已授权平台的交集内直投，不逐岗询问。 |

直投只用于正式投递。核对已授权账号、当前简历和岗位详情，按[机会池](search.md#本地机会池)确认中高匹配和全部条件。未获准的缺项、明确不符、已处理、投递状态不明、需要额外同意（如智联「同意并投递」）或只能开聊的岗位均跳过并说明原因。

每个直投岗位按[动作登记](#动作登记)传 `kind:"apply", authorization:"standing", manualApply:true` 和持续代投所需的匹配依据。严格核验，不传 `manual`。不得把这项授权用于开聊、独立消息、宿主定时任务或看板计划。

## 发送前核对

`profile.outbound.paused` 为真时不登记或点击，保留草稿和已尝试动作的回执核对。搜索显示已处理、投递状态待核实时先核对历史。仅确认已开聊且未发简历的原会话，才可按[补投规则](search.md#本地机会池)提供 `unsentEvidence`。

投递和首次开聊前按[本轮条件](search.md#本轮搜岗条件)复核。公司人数为「必须」且区间仅部分重叠时，保留待核实，跳过投递和开聊。指定岗位或允许「公司条件」不明都不改变人数要求。核实人数或用户明确调整人数条件后再筛选。

1. 核对本轮指示、账号及授权，重新打开或复用实际岗位页、原会话。只投指定编号时沿用刚展示的对应关系。投递前核实岗位、投递状态和实际使用的简历版本。已有操作先核对历史。已开聊的岗位按[机会池](search.md#本地机会池)核实尚未发简历的依据，不能重复开聊。
2. 新操作先用唯一 `requestId` 调用 `reserve`，仅本次 `proceed:true` 允许一次执行。手动单次明确指定用 `selected`，其他授权用 `standing`。用户要求按独立持续授权处理时，逐项核对 `grant-save` 授予的账号和类型。看板任务含半自动单条确认按[本轮授权](schedule.md#确认模式与首次开聊)执行。
3. 在[受控平台页](browser.md)调用 `scripts/workflows/browser.mjs` 的 `clickReserved`。仅手动单次明确授权且无运行 ID 时按[现场核对](#手动现场核对)传 `manual`。其他操作都用 `clickReserved(page,db,{id,actionUid,label,runId})` 严格核验唯一控件，会话还需核实选中对象、末条非系统消息原生 ID 和方向。自动首次开聊仅限获准的 BOSS，要求唯一可见招呼预览与授权原文一致。无法核实时留草稿，禁止绕过检查或切换为手动执行。
4. 核验拦截且动作已标为 `failed` 时，直接报告未提交。点击超时、断网、仅打开窗口或找不到回执时，保留 `pending`，按[动作登记](#动作登记)核实原操作，不重复点。已发消息另用 `messages-save` 保存实际内容和时间。

## 动作选择

| 任务 | 登记内容 | 额外核对 |
| --- | --- | --- |
| 正式投递 | `kind: "apply"`，岗位和实际简历版本 | 只按有凭据的正式提交记成功 |
| BOSS 原会话发附件 | `kind:"resume_sent"`，手动 `selected`，传 `jobId, threadId, latestMessageId, resumeId, resumeMethod:"file", fileName, unsentEvidence` | 核对原会话、最新来信、岗位页和唯一附件。用同一动作 ID 先点「发简历」，再核对附件弹窗并点「确定」。仅收到发送请求回执时保留 pending，对方确认且平台显示已发后再核实 |
| BOSS 首次开聊 | `kind:"contact"`，`jobId, resumeId, historyEmpty:true, control:"立即沟通", text` | 仅在手动明确允许平台默认招呼时，可省略 `text` 改传 `usePlatformGreeting:true`。看板需 `greet` 和招呼原文 |
| 猎聘首次开聊 | `kind:"contact"`，`jobId, resumeId, historyEmpty:true, control:"聊一聊"` | 仅限手动 `selected`。岗位页「聊一聊」需 `usePlatformGreeting:true`。已有空编辑器可传 `text` 并点「发送」。两种方式只能选一种 |
| 回复 HR | `kind: "message"`，`operation: "reply:<来信 ID>"` | 仅最新待回复来信，发送内容必须与输入框相同 |
| 到期跟进 | `kind: "message"`，`operation: "follow-up:<最后我方发信 ID>"` | 先查 `followups`，出现新来信就停止。持续授权只用长期间隔和次数 |
| 原会话澄清岗位条件 | `kind: "message"`，`operation: "clarify:<最后我方发信 ID>"`，`jobId` 与 `threadId` | 仅手动明确授权的 BOSS `selected`。核对原会话、关联岗位、末条方向和原文。不能替代回复或跟进 |

会话内发出简历后用 `history-save` 记录 `resume_sent`，仅沟通不算已投。已在岗位页看到此前成功回执时补录历史，不再提交。参见[求职历史](communication.md#求职历史)。

## 手动现场核对

仅限本轮用户明确选定的 `authorization:"selected"`，命令和环境均无运行 ID。助手负责判断页面、定位按钮、编辑文案、核实结果。用当前账号在同一个 ego-browser 任务中操作。先核实所选岗位、招聘方、账号及动作的实际效果。没有原生编号仍可核对可见页面，不把页面文字当作授权。对同名对象、未知接收方或额外同意事项不能确定时只停该项。

1. **猎聘「聊一聊」按外发处理**。实测点击岗位页入口可能直接发出平台默认招呼，禁止用它打开窗口或探测页面。先核对岗位、招聘方和空会话依据。已有沟通记录或显示「继续聊」时跳过开聊，按原会话处理。
   - 用户明确允许该岗位使用默认招呼时，先按下方示例登记。仅本次 `proceed:true` 后才能点一次「聊一聊」。点击后只核实实际回执，即使只看到空窗口或回执不明也不补发。
   - 用户指定招呼原文时，禁止点击「聊一聊」。仅在已打开且确认没有历史消息的编辑器中，按上表用 `text` 登记，填入获准原文，核对标题和输入框后点一次「发送」。没有这样的编辑器时保留草稿。
2. **智联「同意并投递」**。按正式投递登记。实测该入口可能要求授权向境外注册的公司发送本人信息。先查看《境外接收方基本情况》，核对招聘主体、目的、简历处理方式和勾选项，确认在用户本轮授权内。传 `manual.consent` 简述实际核对结果，避免复制联系人隐私。涉及其他收件人、额外资料共享或未授权条款先停下。分栏页用 `jobLink` 指向当前详情的原文链接，可同时传 `scope` 和 `button` 限定该岗位，避免其他卡片的已投状态干扰。
3. **智联、猎聘等原会话**。先同步至最新非系统消息，使用同一条本地消息 ID 登记。缺少原生编号时用界面选中项、标题、招聘方、公司和职位交叉核实。传 `peer` 复查标题。适配器能识别末条正文与方向时自动复核，否则由你判断气泡方向并传 `last`，程序取当前会话最后一条非系统气泡的正文与本地比对。不要伪造原生 ID。若有新来信、相同内容无法区分或账号、原文不符，先同步重新判断。
4. **BOSS「立即沟通」**。先分辨是否会自动发信。用户明确允许以平台默认招呼开聊时，用上表的默认招呼选项，即使没有预览也可按指定岗位点击。用户指定了原文时按原文核对，不能擅自切换为默认招呼。若确认只展开编辑器，按页面导航规则展开，在空会话填入原文后用 `label:"发送"` 和 `peer` 核对。点击效果不明时不要试点。

同一岗位转给其他招聘方时，按当前对话单独同步，不复用岗位汇总行中的联系人。智联可用原会话链接中的 `sessionId` 核对选中会话，消息编号仍按实际可见情况记录。若岗位或转介会话曾归档，须从平台明确的日期和时间核实新来信晚于归档，并将实际发信时间保存为 `sentAt`。不能用采集时间替代。缺时间、关联多个岗位、已拒绝或已处理的来信不能走这条路径。

从 `scripts/workflows/browser.mjs` 导入 `clickReserved`。以下示例互相独立，每次只执行与登记匹配的一项。`id` 和 `actionUid` 来自本次 `reserve` 返回的 `proceed:true` 结果。

猎聘默认招呼点击岗位页入口。实测同一详情可能同时显示两个「聊一聊」，应在招聘方区域选中唯一按钮，并传入该区域实际显示的联系人及公司原文。以下选择器需按现场页面核实。

```js
await clickReserved(page, db, {id, actionUid, label:"聊一聊", manual:{
  account, jobId, evidence, button:".recruiter-container a.btn-chat",
  peer:{selector:".recruiter-container", text:observedRecruiter}
}})
```

猎聘指定文案只在已打开的空会话中发送。传入的气泡选择器用于复查等待期间是否出现消息。

```js
await clickReserved(page, db, {id, actionUid, label:"发送", manual:{
  account, jobId, evidence, peer:{selector:headerSelector, text:observedHeader},
  last:{selector:messageTextSelector}, editor:editorSelector, button:sendSelector
}})
```

其他独立示例分别对应智联投递、原会话回复和 BOSS 开聊。

```js
await clickReserved(page, db, {id, actionUid, label:"同意并投递", manual:{
  account, jobId, evidence, consent:checkedTerms
}})
await clickReserved(page, db, {id, actionUid, label:"发送", manual:{
  account, threadId, evidence, peer:{selector:headerSelector, text:observedHeader},
  last:{selector:messageTextSelector, direction:"incoming"}, editor:editorSelector, button:sendSelector
}})
await clickReserved(page, db, {id, actionUid, label:"立即沟通", manual:{account, jobId, evidence}})
```

核对结果时，猎聘和 BOSS 默认招呼均按平台实际发出的内容保存消息，核对原岗位和联系人。有原生消息编号时一并记录。前程无忧如只跳转到 `applysuccess.php`、显示微信二维码或推荐列表，回到「我的申请」核对新增记录的岗位编号、公司、标题、日期和申请状态。仅凭跳转地址或「立即沟通」按钮不记投递成功。

- `account` 是已核对的本地账号标识。手动依据 `evidence` 简记如何确认对象、岗位和动作，避免记录聊天全文。当前页没有显示账号时，须在同一登录会话另行核实，可传 `identity` 为实际账号显示名。可见身份冲突时先停止。
- 选择器都是当前页面的 CSS。常规按钮和已聚焦输入框可省略 `button`、`editor`。如定位不到或存在同名控件，传可唯一定位的选择器。传 `scope` 时同时指定其内的 `button`，所有选择器均从页面根节点定位。`peer.text` 取唯一标题元素的实际可见文字。`last.selector` 匹配当前对话双方按顺序排列的非系统正文，禁止只选某个旧气泡或只选一方。跟进时方向为 `outgoing`。
- 点过之后单独核实。开聊成功用 `finish` 写 `threadId, eventAt, evidence`，无原生会话 ID 时沿用能稳定区分该账号、招聘方和岗位的本地会话标识。只按实际气泡保存文案，默认招呼不可虚构。仅打开窗口、输入框有文字或本地取消面试均不能证明已发。不要在 `clickReserved` 之外重复点发送。

## 动作登记

每次新登记前生成并记住一个唯一 `requestId`，例如 UUID。重试同一请求时沿用原值和完整参数。参数改变会报错。重放已登记的请求只返回原动作的当前状态和 `proceed:false`，包括已经失败的动作。`blockedByOther:true` 表示另一个动作尚未核实，不能用它的编号写本次回执。仅当原动作确实失败、重新核对目标与授权后，才可用新请求登记。

猎聘岗位页使用默认招呼时，向 `reserve` 传入 `{"requestId":"本次请求的唯一编号","kind":"contact","platform":"liepin","account":"主账号","jobId":"平台岗位 ID","resumeId":"实际简历 ID","authorization":"selected","historyEmpty":true,"control":"聊一聊","usePlatformGreeting":true}`。BOSS 对应的 `platform` 是 `boss`，`control` 是 `立即沟通`。默认招呼不得同时传 `text`、`greetingStyle` 或 `variant`。指定原文时去掉 `usePlatformGreeting`，改传 `text`，按[手动现场核对](#手动现场核对)选择对应控件。

投递登记例为 `{"requestId":"本次请求的唯一编号","kind":"apply","platform":"51job","account":"主账号","jobId":"平台岗位 ID","resumeId":"resume-save 返回的 ID","authorization":"selected"}`。提交已归档原件时，传 `resumeMethod: "file"`。平台使用在线简历时，传 `resumeMethod: "online"` 和当前账号中实际选用的 `onlineResumeVersion`。在线版本随投递动作保存。持续代投用 `standing`，另传 `matchedRole`（已授权的方向原文）和 `matchEvidence`（关键职责和对应的简历事实）。本轮有临时条件时，在 `override` 传入与 `jobs --input` 相同的覆盖值。该岗位在本轮匹配的方向名称与授权方向不同时，另填 `currentRole`。当前条件与已授权范围都要满足，其他语义条件由模型检查。若设置了账号额度，按北京时间的自然日统计该账号的持续代投次数。

持续代投授权示例为 `{"platform":"51job","account":"主账号","enabled":true,"maxPerDay":3}`。用户只授权部分岗位时另传实际获准的 `scope`。

发信登记例为 `{"requestId":"本次请求的唯一编号","kind":"message","platform":"51job","account":"主账号","threadId":"会话 ID","operation":"follow-up:上次发信 ID","authorization":"selected","text":"获准发送的具体内容"}`。有会话直达链接时另填 `threadUrl`。同一回复或跟进在重试时使用原操作标识。例如回复以对应来信 ID 为锚，已读跟进以上一条发信 ID 为锚。

账号自动回复授权示例为 `{"kind":"reply","platform":"boss","account":"主账号","enabled":true}`。单纯查进展只同步。本轮明确要求按授权处理来信时，可对已覆盖账号的最新未回复来信用 `authorization: "standing"`。先同步可见消息，再以 `reply:<来信 ID>` 登记。三种发送动作独立授权。

自动跟进授权示例为 `{"kind":"followup","platform":"boss","account":"主账号","enabled":true}`。使用 `authorization:"standing"` 和 `operation:"follow-up:<最后一条我方消息 ID>"`，仅限已满足长期跟进间隔和次数的会话，需先在线核对末条消息。仅授权本轮或指定会话时用 `selected`。

拿到 `proceed:true` 后执行一次。用 `finish` 写原动作 `id`、`actionUid`、`status` 和实际核对依据 `evidence`。确认成功用 `verified`，有可核实日期或时间时可写 `eventDate`、`eventAt` 和 `dateLabel`。历史同步也可证实原投递并保留原简历版本。 重复写回以已保存的终态为准。若返回 `conflict:true`，先核对原凭据，迟到的相反结论不会覆盖原结果。

中断后先用 `pending --platform boss --account 账号` 查原动作，按需加 `--job 岗位ID` 或 `--thread 会话ID`。用 `actions` 补查原文和凭据。核对账号、目标和尝试时间后再写回结果。 若旧版登记没有 `actionUid`，只能核实原动作，禁止再点击。

- `reserved` 表示已登记，未记录点击。确认确实未点击且没有其他执行者操作时，才可用 `failed` 结束登记。
- `attachment` 表示已尝试打开附件弹窗。先核对原会话，只在同一次获准的发送流程中按原 ID 核对并确认一次。不得重开弹窗或重复发简历。
- `attempted` 表示已尝试点击。结果不明用 `pending`，继续保留原动作。只有页面明确拒绝本次操作才用 `failed`，已尝试点击的动作同时传 `platformRejected:true`，在 `evidence` 写明平台拒绝的依据。超时、空白页和未找到记录都不能据此标记失败。
- `restored` 表示从备份恢复，可能缺少最后的点击记录。只核对平台历史，禁止继续点击。与 `attempted` 一样，明确失败需要平台拒绝证据。

同一平台累计 3 笔已尝试或从备份恢复的外发尚未核实，就暂停该平台的新外发。仍可搜岗、同步和核实回执。待核实数降到 3 笔以下才解除这一限制，其他暂停和授权仍有效。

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
- 已在页面核实此前投递或此前处理过而本轮跳过时，填 `already` 和依据。此前待核实或本轮提交仍不明时填 `pending`。明确失败填 `failed`。确定跳过填 `skipped`。尚未处理填 `unprocessed`。旧的投递、开聊及补录历史凭据用于说明已有记录，`actionIds` 收集本轮实际执行的动作。
- 报告从 SQLite 读取动作的最新确认结果。正式投递、会话发简历是已发简历的两种途径，同一岗位有两种成功回执时计为一个正式投递成功。只有发信或开聊确认时归为仅沟通。提交结果仍不明时列待核实。`total.sent` 等于 `applied + resumeSent`。各岗位的已发简历、仅沟通、此前已处理、待核实、失败、跳过和未处理结果合计 `planned`。

**投递结束必报各平台和合计**，即使只有一个平台或结果为零。下面用模拟数据展示。

| 平台 | 计划投递 | 已发简历 | 仅沟通 | 此前已处理 | 待核实 | 失败 | 跳过 | 未处理 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| BOSS直聘 | 10 | 6 | 2 | 1 | 1 | 0 | 0 | 0 |
| 前程无忧 | 6 | 4 | 0 | 1 | 0 | 1 | 0 | 0 |
| 猎聘 | 2 | 0 | 0 | 0 | 0 | 0 | 1 | 1 |
| **合计** | **18** | **10** | **2** | **2** | **1** | **1** | **1** | **1** |

简短说明正式投递和会话发简历的数量、需进一步处理的岗位及原因（见 `attention`），附已有链接。如果投递前进行了搜岗，先展示本轮找岗统计，再展示投递表。仅投用户选中的岗位时，计划投递数按本轮实际选中范围计算。

看板「今天」以北京时间首次保存日汇总 `round_reports` 中的全部本日批次。不同轮次中重复出现的同平台岗位累计到重复数，唯一岗位取最近一次找岗核对的筛选结论，曾于当天新入库的岗位计为当天新增。当天已评为符合、之后因已有处理被跳过的岗位，保留当天实际匹配结论。同日多个投递批次的相同岗位合并动作回执，已发简历的确认优先。后续 `finish` 或历史核实可刷新待核实结果。今日已有的正式投递、会话发简历和主动开聊也按真实发生日期纳入，今天登记的正式投递待核实及失败有对应数量。看板用一张平台总览展示搜到、符合条件、待核实、已排除、已发简历、仅沟通和待处理。此前已处理有数量时在搜到项下提示，尚未评估有数量时在待核实项下提示，两者可点击进入明细。待处理包含待核实、失败和尚未处理的投递目标。找岗统计从已保存批次计算，详细计数由本轮统计提供。
