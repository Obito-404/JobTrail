# 投递与开聊

## 发送前核对

1. 核对本轮指示、账号及授权，重新打开或复用实际岗位页、原会话。只投指定编号时沿用刚展示的对应关系。投递前核实岗位、投递状态和实际使用的简历版本。已有操作先核对历史。已开聊的岗位按[机会池](search.md#本地机会池)核实尚未发简历的依据，不能重复开聊。
2. 新操作先 `reserve`，仅本次 `proceed: true` 允许一次执行。手动单次用 `selected`。明确按持续授权处理时用 `standing`，独立的代投、回复、跟进按平台账号用 `grant-save` 分别管理。看板运行及半自动单条确认按[本轮授权](schedule.md#确认模式与首次开聊)执行，不新增持续授权。
3. 在[受控平台页](browser.md)调用 `scripts/workflows/browser.mjs` 的 `clickReserved(page,db,{id,label,runId})`。使用唯一可见控件的实际文字。等待后会复查账号、授权、状态、目标和适用条件。原会话操作必须核对页面末条非系统消息的原生 ID 和方向。无法可靠核实或文案不符时停止并保留草稿，不能改为直接点击。
4. 若核验拦截且动作已标为 `failed`，直接报告未提交。对仍为 `pending` 的动作，只有确定未点击且没有其他执行者尝试，或有平台失败凭据时才用 `finish` 记为 `failed`。已尝试点击后断网、超时、仅打开窗口或结果不明，保留 `pending`，只核实原页，不重复点。已发消息另用 `messages-save` 保存实际内容和时间。

## 动作选择

| 任务 | 登记内容 | 额外核对 |
| --- | --- | --- |
| 正式投递 | `kind: "apply"`，岗位和实际简历版本 | 只按有凭据的正式提交记成功 |
| BOSS 首次开聊 | `kind: "contact"`，`jobId, resumeId, historyEmpty:true, control:"立即沟通", text` | 单次需明确开聊授权。看板需 `greet`。以用户确认的招呼原文核对页面实际可见的招呼，无法核对不点。成功时 `finish` 需会话 ID、实际发信时间和凭据 |
| 回复 HR | `kind: "message"`，`operation: "reply:<来信 ID>"` | 仅最新待回复来信，发送内容必须与输入框相同 |
| 到期跟进 | `kind: "message"`，`operation: "follow-up:<最后我方发信 ID>"` | 先查 `followups`，出现新来信就停止。持续授权只用长期间隔和次数 |
| 原会话澄清岗位条件 | `kind: "message"`，`operation: "clarify:<最后我方发信 ID>"`，`jobId` 与 `threadId` | 仅手动明确授权的 BOSS `selected`。核对原会话、关联岗位、末条方向和原文。不能替代回复或跟进 |

会话内发出简历后用 `history-save` 记录 `resume_sent`，仅沟通不算已投。已在岗位页看到此前成功回执时补录历史，不再提交。参见[求职历史](communication.md#求职历史)。

## 动作登记

投递登记例为 `{"kind":"apply","platform":"51job","account":"主账号","jobId":"平台岗位 ID","resumeId":"resume-save 返回的 ID","authorization":"selected"}`。提交已归档原件时，传 `resumeMethod: "file"`。平台使用在线简历时，传 `resumeMethod: "online"` 和当前账号中实际选用的 `onlineResumeVersion`。在线版本随投递动作保存。持续代投用 `standing`，另传 `matchedRole`（已授权的方向原文）和 `matchEvidence`（关键职责和对应的简历事实）。本轮有临时条件时，在 `override` 传入与 `jobs --input` 相同的覆盖值。该岗位在本轮匹配的方向名称与授权方向不同时，另填 `currentRole`。当前条件与已授权范围都要满足，其他语义条件由模型检查。上限以中国当地日期计算该账号的持续代投次数。

持续代投授权示例为 `{"platform":"51job","account":"主账号","enabled":true,"maxPerDay":3}`。用户只授权部分岗位时另传实际获准的 `scope`。

发信登记例为 `{"kind":"message","platform":"51job","account":"主账号","threadId":"会话 ID","operation":"follow-up:上次发信 ID","authorization":"selected","text":"获准发送的具体内容"}`。有会话直达链接时另填 `threadUrl`。同一回复或跟进在重试时使用原操作标识。例如回复以对应来信 ID 为锚，已读跟进以上一条发信 ID 为锚。

账号自动回复授权示例为 `{"kind":"reply","platform":"boss","account":"主账号","enabled":true}`。单纯查进展只同步。本轮明确要求按授权处理来信时，可对已覆盖账号的最新未回复来信用 `authorization: "standing"`。先同步可见消息，再以 `reply:<来信 ID>` 登记。三种发送动作独立授权。

自动跟进授权示例为 `{"kind":"followup","platform":"boss","account":"主账号","enabled":true}`。使用 `authorization:"standing"` 和 `operation:"follow-up:<最后一条我方消息 ID>"`，仅限已满足长期跟进间隔和次数的会话，需先在线核对末条消息。仅授权本轮或指定会话时用 `selected`。

拿到 `proceed: true` 后执行一次。随后用 `finish` 写 `id`、`status`、`evidence`。平台确认使用 `verified`，平台明确拒绝或已确知未提交使用 `failed`，结果仍不明确使用 `pending`。确认投递后，有可核实日期或时间时可写 `eventDate`、`eventAt` 和 `dateLabel`。核实时用原动作 ID，历史同步可证实原投递并保留原简历版本。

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
