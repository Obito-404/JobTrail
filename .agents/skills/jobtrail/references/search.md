# 搜岗与匹配

先复核本地机会，再[在线搜岗](browser.md#搜索投递和核实)。明确仅看收藏或本地时只做相应查询。当前账号的动作与回执按平台、账号和原生岗位 ID 核对，其他岗位或其他账号的历史只供参考。单独汇报本地复核和新增搜索数量，同岗位只列一次。

## 本轮搜岗条件

1. 开始搜岗前读 `profile --brief`，核对账号和实际简历时再读完整 `profile`。档案缺省平台为前程无忧。用户点名的平台写入本轮 `platforms`。先用已存和本轮提供的信息，只有缺少无法开展查询的条件时才集中问缺的项。有明确公司、岗位或链接时按已知范围继续。薪酬待定时带上「薪酬待定」并继续搜。
2. 临时调整以本轮条件为基础。比如已选东莞，用户说「这次也看深圳」，用 `{"locations":["东莞","深圳"]}` 作为覆盖。明确要长期修改时，从最新的 `profile.preferences` 合并指定字段，经 `prefs-save` 保存后重读档案。网页保存后也重读档案。
3. 用 `profile --brief --input -` 核对覆盖，显示 `search.summary` 的关键条件和本轮其他明确要求，条件可用时直接开始。`search.missing` 列的是待补字段，`preferences` 仍是持久化的值。给 `jobs --input` 及授权投递的 `reserve.override` 传这轮同一份覆盖。查询本轮结果时，用对应的 `--platform` 和观察到的 `--job` ID 限定范围。

本轮临时条件在 `profile`、`jobs`、`favorites` 中直接传入，`opportunities`、`search-start`、`reserve` 用 `override`。增量搜岗在创建时绑定条件，后续批次沿用。看板任务只用已保存的偏好。

按[偏好与档案](profile.md#偏好与档案)核对硬条件。招聘月薪下限须落在期望范围内。公司人数为「必须」且 `companySizeFit` 为 `partial` 时，保留待核实，不计入 `reviewAllowed`，不投递、不开聊。人数未披露、作息不明等缺项按已保存的分类设置处理，只合并本轮明确允许的分类，全部获准才可投。已放行的缺项仍保留原因，不反复补采。投递回执不明始终先核实。

## 本地机会池

找工作先运行 `node scripts/jobs.mjs opportunities --input -`，传 `{"phase":"assess","limit":20,"after":null}`。默认用偏好平台，也可重复指定 `--platform`。先核对完整 JD，再补缺项。每批保存后把 `nextAfter` 原样传给下一次的 `after`，返回 `null` 时结束。这样已处理的岗位离开队列也不会跳过下一批。仅查看时仍可用 `limit` 和 `offset` 或 `all:true`。列表标题已明确违反排除条件时，按实际标题记录低匹配依据并跳过详情。缺 JD 的岗位不能直接投递。`reasons` 说明具体阻塞，`needsMatch` 标识仍需匹配。

- `ready` 对应看板「可投递」。岗位详情齐全，有当前简历的中高匹配结论。硬条件和最新有效评估中若有缺项，必须全部获准，按 `reviewCategories` 说明。用 `jobs` 按平台和 ID 读详情。该分组只说明岗位资格，仍需核对[本次授权](application.md#手动搜岗后的投递方式)、当前页面、账号、有效性、历史和实际简历。
- chat 为已有沟通但没有确认发过简历。先查 pipeline、actions、chats，再核对原会话及当前岗位。verify 先用 `pending` 查原动作 ID 和核对提示。已有动作凭据用 history-save 或原动作 finish。入口写「继续沟通」时，先核对原会话，避免重复发信。
- 已核实同账号、同岗位只有沟通，原会话和岗位页均确认尚未发简历，且有可用的正式投递入口时，按授权在 apply 的 reserve 里填 unsentEvidence，写明当前页面和会话的具体依据。半自动流程在 review-save 和单条确认时也核对这一项。需要有效的中高匹配，已拒绝、归档、已发过、待确认或进面试的岗位跳过。只允许正式投递，禁止重复首次开聊。没有确认凭据时继续留待核对。
- assess 用当前简历比对 JD，按高、中、低或待核实逐条用 match-save 保存。优先核对缺项的原文、福利标签和公司卡片。实际没有披露的条件单独列明。先完成本批评估再开下一批，结束时复查仍未评估的岗位和原因。结束后单独汇报本地机会复核、实际发送和剩余数量，线上找岗统计只记实际搜到的岗位。

## 分批搜岗与本地检查

1. 新搜岗用 `search-start --input -`，输入如 `{"platforms":["boss"],"requestId":"本轮唯一编号"}`。省略 `platforms` 沿用偏好。新请求先生成唯一 `requestId`。响应丢失时用相同编号和原参数重试，返回原轮次的最新进度。编号相同但参数变化会报错。保存返回的 `round.id`，第一批使用 `nextBatchId`。先核对并保存所选平台的账号。
2. 每页用 [collectCandidates](architecture.md#平台操作接口) 采集，传 `roundId`、`batchId` 和可选的 `checkpoint`（关键词及页码）。它已在同一事务保存列表、去重结果、报告和进度。手动提取列表时才调用 `search-batch --input -`。两者只选一个。
3. 同一批重试沿用原编号和输入。不同页面即使出现相同岗位，也用返回的新 `nextBatchId`。同一条目重读或补详情不算新一批。保留实际重复条目，无法识别编号的条数记入 `missingId`。补齐时另传 `resolvedMissing`，不重复增加总数。

```json
{
  "roundId": "本轮 round.id",
  "batchId": "本批 nextBatchId",
  "platform": "boss",
  "account": "已核对的当前账号标识",
  "checkpoint": "开发 第 1 页",
  "missingId": 1,
  "jobs": [
    {"id":"A","title":"开发工程师","company":"示例公司","location":"东莞","monthlyMinCny":12000},
    {"id":"B","title":"应用工程师","company":"另一家公司","location":"东莞","monthlyMinCny":15000}
  ]
}
```

仅打开 `detailIds` 中的岗位。已处理、待核实的历史动作、明确排除、本轮重复及有效缓存由程序处理。曾收录、此前明确失败或同公司其他岗位仍可参与筛选。用 `collectCandidateDetail` 采集或 `jobs-save` 补录详情，再用 `jobs` 读取最新 JD 和硬条件。实际投递前仍需核对并登记。

列表可跳过重复匹配的前提是详情和分析都在 24 小时内，简历、岗位内容、求职方向和文字要求均未变。只改薪资门槛等硬条件时，程序重算筛选结果。新保存的中高匹配在当前列表和详情都通过时仍可复用。列表关键信息不全时先查详情，低匹配、待核实及旧版记录沿用严格检查。已有投递和回执待核实仍优先处理。

每批核对后立即用 `search-assess --input -` 保存。沿用本批编号，按需分次提交，成功后只处理剩余岗位。下面是示例，实际依据必须来自当前岗位和简历。

```json
{
  "roundId": "本轮 round.id",
  "batchId": "刚采集的批次 ID",
  "platform": "boss",
  "matches": [
    {"id":"A","resumeId":"当前简历 ID","role":"开发","level":"high","strengths":["项目开发"],"reason":"有对应的开发经验","advice":"优先核对"}
  ],
  "blocked": [{"id":"B","reason":"详情页面未能加载"}]
}
```

- 长期偏好用 `matches`（同 `match-save`），与统计一起提交。临时条件只用 `assessments`，每项填 `id,status,reason`，不改写长期匹配。每个岗位每次只进一个列表。
- `assessments.status` 为 `matched`、`excluded`、`review` 或 `already`。`review` 可传 `reviewCategories`（作息、薪资、学历、地点与距离、公司条件、岗位匹配、投递状态、其他）。详情页有既往投递或沟通凭据时，用 `already` 记录依据并补录历史。无法核对的填 `blocked`，不要编造匹配。结束前可在原批次补交已核实的结果。
- 中断后用 `search-status` 查未完成的轮次。用 `--input -` 传 `{"roundId":"原编号"}` 查 `lastBatch.checkpoint`、`next` 和 `blocked`。按 `next.platform` 和 `next.batchId` 处理 `next.detailIds`。其中 `next.savedDetailIds` 是本批列表采集后保存且距今不到 24 小时的详情，先用 `jobs` 本地读取。`next.visitIds` 仍需核对身份和页面后查看。两组都要用 `search-assess` 记录结果。账号、偏好、简历或计划变化时另起一轮，恢复搜岗不授予外发权限。

## 本轮找岗统计

`remaining` 为零且搜索范围核对完毕后，调用 `search-finish --input -`，传 `{"roundId":"本轮编号"}`。有阻塞项照实汇报。还要续查时用 `search-status` 读取进度，保留未完成轮次。列表和评估写入只返回简要计数，完整统计见查询和结束结果。

旧接口仍支持无 `batchId` 的 `search-batch` 及累计式 `search-report`。后者以相同 `roundId` 和递增 `revision` 传完整 `observed`、`receipts` 和累计 `assessments`，保留初筛回执与重复次数。旧接口不能覆盖新创建的增量轮次。

输出中的 `total` 为本轮总计，`platforms` 为各平台统计。`found = duplicates + unique + missingId`（按平台和原生岗位 ID 去重）。`unique = added + existing + unrecorded`，其中 `unrecorded` 是尚未确认本轮成功入库的职位。`initial` 汇总列表硬条件通过、待核实、排除、此前已处理和尚未初筛。`final` 汇总明确符合、待核实、排除、此前已处理和尚未评估，两组各自合计 `unique`。`already` 指前置检查或候选原页确认此前已有处理的岗位，`newMatched` 是最终符合中本轮新收录的数量，`exclusionReasons` 按每个已排除岗位的一条主要原因计数。

每次结束先给「本轮找岗统计」，即使为零也列核心数字。下面用模拟数据展示格式。

1. 实际搜到 60 条，重复 10 条，去重后 50 个，岗位 ID 待核实 0 条。
2. 本轮新收录 35 个，本地已有 15 个，入库待确认 0 个。
3. 此前已处理 12 个。其余岗位初筛通过 24 个、待核实 5 个、排除 9 个、尚未初筛 0 个。
4. 最终符合 18 个（新收录 12 个）、待核实 5 个、排除 15 个、此前已处理 12 个、尚未评估 0 个。

多平台时附各平台的搜到、重复、去重后、此前已处理、最终符合、待核实、排除和尚未评估数。待核实项同时列明其中按偏好允许投递的 `reviewAllowed` 数量。根据 `reviewCategories` 汇报有数据的待核实原因及数量，同一岗位有多个待核实项时会同时计入这些分类。列主要排除原因及各自数量，然后给候选编号和链接（只展示一部分时明确展示了几个）。部分完成或遇到平台验证时列实际查询范围与受阻原因。搜岗统计取本轮列表输入。本地全库试算用 `prefs-preview`。如果本轮还有投递动作，追加[本轮投递统计](application.md#本轮投递统计)。

排除应基于当前岗位明确的不符合条件或实际职责。招聘主体未披露、同公司其他岗位已有处理记录时，保留当前岗位待核实并标注原因。同平台账号的已确认同一岗位动作才进入此前已处理。看板的当前岗位列表会把此前仅依据公司身份不明或同公司历史记录排除的岗位重新列为待核实，另有该岗位确认动作的列为此前已处理。

## 匹配分析

用当前模型结合 JD 和已确认的简历事实评估候选。仅复核本地机会时用 `match-save`，在线增量搜岗用 `search-assess` 的 `matches`。两者共用以下匹配字段。

```json
[{"platform":"boss","id":"岗位ID","resumeId":"当前简历ID","role":"AI 应用","level":"high","strengths":["有知识库部署经验"],"gaps":["需确认出差频率"],"reason":"岗位要求内部知识库上线，简历中有同类项目。","advice":"优先考虑"}]
```

`level` 可取 `high`、`medium`、`low`、`review`（岗位匹配信息仍待核实，可传 `reviewCategories`）。只记录可以说明的依据，缺少优势可传空列表。专项核实已有岗位时用 `match-save` 保存当前结论，匹配低归入已排除，明确匹配且硬条件通过归入符合条件，仍有未知条件归入待核实。简历、职责或关键偏好变化后检查 `matchStale`，过期结果重新评估。匹配度不覆盖硬条件或用户授权范围。岗位页明确显示有效性时，在 `jobs-save` 传入 `availability`，含 `status`（`open`、`closed`、`unknown`）、`checkedAt` 与 `evidence`。核实下架时更新有效性并保留历史动作。详情、公司资料和坐标分别记录核对时间。

临时改了岗位方向或文字条件时，在 `search-start` 传入 `override`，把本轮判断写入 `search-assess` 的 `assessments`。复用判断要核对当时的简历版本、岗位内容和方向等文字条件。`match-save` 只保存按长期方向和文字条件核实的结果。按 `screen.status` 区分通过初筛、待核实和排除。候选给连续编号，附岗位、公司、薪资、工作地点、原链接和一条实际匹配依据。用户说「看第 2 个」时沿用刚展示的编号。有硬条件待核实的候选按 `screen.reasons` 标注，已排除的岗位只在用户需要时列明。数量不足时，用本轮观察到的岗位说明主要排除原因和待核实项。可核实的离家直线距离有助于选择时一并展示。

- 用户要求核实待核实岗位的作息时，先读取本地 JD 和当前筛选结果，再按[分批补录](browser.md#分批补录)的作息专项队列补查仍有机会的岗位。优先处理只有作息未确认且尚缺详情的岗位，读取招聘方明确的安排并保留原文。仍缺乏依据的岗位继续待核实。
- 用户要求全面复核现有岗位时，用当前简历逐条核对已保存及补采的实际 JD，明确符合、明显偏离求职方向和条件未知的岗位分别用 `match-save` 记录相关依据。缺少详情或遇网页限制时依据已存信息保留待核实，汇报实际核对范围。专项复核结果更新当前看板分类。
- 岗位排除需要明确的硬条件或实际职责依据。招聘主体未披露时列为公司条件待核实。同一公司其他岗位的投递、开聊或沟通记录仅供参考，当前岗位按其自身平台原生 ID、账号及实际职责独立核对。仅有职位标题、职责信息不足时保留待核实，当前岗位的已确认动作仍按本地此前处理记录判断。

只有明确要求且授权覆盖时才继续[投递或开聊](application.md)。收藏和屏蔽见[距离和公司](profile.md#距离和公司)。筛选收藏也要核对平台、已处理、下架及黑名单。同步正式投递历史和补录旧岗位分开执行，补资料默认每平台最多 3 个，要求补全时分批继续。

## 岗位和公司资料

每条岗位包含 `platform`、平台原生 `id`、`title`、`company`、`url`（职位原文链接）、`description`、`location`（保留招聘方地点原文，筛选时兼容“深圳”“深圳市”“深圳·南山区”）、`salaryLabel`（招聘方薪资原文）、`monthlyMinCny`（招聘月薪下限，单位为人民币元）、`workSchedule`（岗位明示的作息，取[偏好与档案](profile.md#偏好与档案)列出的五种之一或 `unknown`）和可选的 `workScheduleEvidence`（招聘方标注的作息原文）。`address` 是岗位实际工作地址列表，按网页标注保存，多个地点逐项填入。单条地址文本写入时也会转成列表。岗位原文随记录保存。旧岗位仍可读取，明确的 JD 表述（如五天八小时工作制、每周工作五天、隔周双休）或原双休标记会参与当前筛选。没有详情、详情未标明作息、有冲突三种情况在明细中分别提示。

`workplaceCoordinates` 记录招聘平台给出的工作地点坐标。传入列表，每项包含 `address`（对应 `address` 里的工作地址）、数值 `lat` 和 `lng`、原始 `crs`（`gcj02`、`bd09` 或 `wgs84`）和 `sourceUrl`（核对过的职位详情，省略时使用 `url`）。只有一个明确工作地址或岗位只披露地图点时，坐标项中的 `address` 可以省略。补录旧岗位可只传 `platform`、`id` 与坐标。原工作地址或城市变更时，已不适用的旧点随之清理。看板统一用 WGS84 计算直线距离，展示到高德底图时转换为 GCJ-02。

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
