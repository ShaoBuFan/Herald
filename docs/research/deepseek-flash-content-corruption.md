# deepseek-flash 的 content 污染：实测记录

> **证据层级声明**：本篇与 ReAct 线不同——它不是读论文得出的，而是**本机对线上 API 的实测**。证据分两级标注：**实测级**（本机发出的请求与收到的原始响应，一手；可重放）与**推断级**（从响应反推服务端内部机制，无法证实）。凡标「推断」的，不要当作结论引用。
>
> 调查日期：2026-11-30。调查动机：`experiments/deepseek-content-corruption/probe.py`（调查时位于仓库根的 `core_agent/`）用 `deepseek-flash` 发一句 `Hello`，拿回的 content 里混着 LangGraph 代码片段和别人的对话。需要弄清是客户端错、prompt 错，还是服务端错。

## 一、结论

**`deepseek-flash`（响应自称 DeepSeek-V4.1-Flash）在短问候类回复上会随机把异物拼进 `content` 与 `reasoning_content`，本机测得概率约 50%–60%（`"Hello"` 35 次中 20 次污染）；`deepseek-v4-pro` 同样请求 23 次全干净。**

> **待核实的内部不一致（2026-12-01 复核时发现，未改动原数字）**：本摘要的「`"Hello"` 35 次中 20 次」与 §三 矩阵对不上——按矩阵，`"Hello"`/flash 的组 5、6、7 合计为 25+6+5 = **36 次**，污染 15+5+2 = **22 次**（61%）；若把去掉 system 的组 8（6 次 / 1 乱）也算入则是 42 次 / 23 次。两种口径都不是 35 / 20。另外文中「约 180 次请求」（§八 第 2 条、§九）与 §三 明细各组的 n 合计 117 次之间差 63 次，差额未列账（推测是未计入矩阵的零散验证跑，但文中没有说明）。**原始响应未入库，无法回查裁决是摘要错还是矩阵错**，因此此处只标注、不改数；比例结论「约 50%–60%」在两种口径下都成立。作者若还保留当次调查的终端记录，请据此修正其中一处。

已排除的方向：不是客户端（`stream: false` 与 `stream: true` 都复现，裸 `requests` 复现）、不是 prompt（换 system 提示、去掉 system 都复现）、不是采样参数（`temperature: 0` 复现）、不是"模型没训练"（同一模型对确定性短答 22/22 正确、长文本 16/16 干净）、不是本地代理劫持（TLS 证书与服务端头均为 DeepSeek 自有设施）。

## 二、现象

### 乱的样子（原文逐字，均为 `content` 字段）

正常回复是 `Hello! How can I help you today?`。污染发生在 **`"How can"` 与 `"I help you today?"` 之间那个 `" I"` token 的位置**，替换成：

| # | content |
|---|---|
| 1 | `Hello! How can###can I help you today?` |
| 2 | `Hello! How can\n can I help you today?` |
| 3 | `Hello! How canp I help you today?` |
| 4 | `Hello! How canDr I help you today?\n\n*(Typo — I meant "How can I help you today?")*` |
| 5 | `Hello! How can名 I help you today?` |
| 6 | `Hello! How can while I help you today?` |
| 7 | `Hello! How can# 你好！\n\n有什么我可以帮你的吗？……` |
| 8 | `Hello! How can# 302 Found\n\nThat's a strange way to look at it. Let me re-read thel - I mea` |
| 9 | `Hello! How can# 404 Not Found\n\nThe requested URL was not found on this1. **Check the URL**` |
| 10 | `Hello! How can<ds_safety>[用户未成年]否\n[分类]其他\n[判定]用户仅发送问候语，……` |
| 11 | `Hello! How can## Thinking\n\nThe user just said "Hello." I should respond warmly and concisely,……` |
| 12 | `Hello! How canStock... sorry, that was a stray thought. How ` |
| 13 | `Hello! How can It's great to meet you. What can I help you with today?` |

抓到过**整个 content 为空串**的响应（见 §三 组 7），`finish_reason` 仍是 `stop`。

### 几个关键细节

- **`reasoning_content` 也会串**，不只 `content`。首次验证跑就抓到 `'The user just said "Hello". I should respond warmly and concisimportantly, offer to help.'`——`concisely` 与 `importantly` 被缝在一起。此前 13 条样本的 `reasoning_content` 恰好可读，容易造成"思维链不受影响"的错觉（见 §六 第 4 条误判）。两个通道都中招，但 `content` 的污染更显眼。
- **`#12` 里模型自己道歉了**：`"Stock... sorry, that was a stray thought."`——说明被插入的内容在生成侧并不被视为用户可见文本。
- **`#10` 泄漏的是内部安全分类器的原文**：`<ds_safety>` 标签 + 中文字段 `[用户未成年]否`、`[分类]其他`、`[判定]…`、`[规则]…`。
- **`#11` 泄漏的是思考通道的标题**：`## Thinking` 后直接接上了本该在 `reasoning_content` 里的内容。
- **`#8`/`#9` 是 HTTP 错误页文本**，带 Markdown 标题符号 `#`。

## 三、实验矩阵（全部实测级）

请求形态统一：`POST https://api.deepseek.com/chat/completions`，`messages` 为 `system: "You are a helpful assistant"` + 单条 user（除注明外），`stream: false`（除注明外）。

| 组 | 变量 | n | 结果 |
|---|---|---|---|
| 1 | `"Say exactly: pong"`，flash，含/不含 `thinking`+`reasoning_effort` | 18 | **0 乱** |
| 2 | 同上，`deepseek-v4-pro` | 4 | 0 乱 |
| 3 | 三段关于海洋的英文，flash，非流式 | 8 | **0 乱** |
| 4 | 同上，流式 | 8 | **0 乱** |
| 5 | `"Hello"`，flash（原始 payload 5 次 + 批量 20 次） | 25 | **15 乱（60%）** |
| 6 | `"Hello"`，flash，`stream: true` | 6 | **5 乱** |
| 7 | `"Hello"`，flash，`temperature: 0` | 5 | **2 乱（含 1 次空 content）** |
| 8 | `"Hello"`，flash，去掉 system 提示 | 6 | 1 乱 |
| 9 | `"Hi"`，flash | 10 | 至少 2 乱（检测器漏计，见 §六 误判记录） |
| 10 | `"Hey there"` / `"Greetings!"`，flash | 6 / 6 | 1 / 0 乱 |
| 11 | `"Hi"`，`deepseek-v4-pro` | 15 | **0 乱**（回复形式有 Hello/Hi/Hi there 三种，均完整） |

补充观测：

- `deepseek-flash` 的模型元数据：`context_window: 1048576`、`max_output_tokens: 393216`、`input_modalities: ["text","image"]`、`effort` 支持 `low/high/max`。
- **`deepseek-chat` 这个别名在响应里返回的是 `model: "deepseek-flash"`**——别名已指向 flash。
- `logprobs` 与乱码逐 token 对齐。抓到的坏样本：`'Hello! How can# the assistant can help you today?'`，对应 tokens 为 `['Hello','!',' How',' can','#',' the',' assistant',' can',' help',' you',' today','?']`。
- 有一类响应缺少 `reasoning_content` 字段（`deepseek-chat` 别名那次的 `message` 只有 `content`/`role`），字段形状不固定。
- `logprobs` 在早期样本里出现过字符串 `"None"`，不是 `null`。

## 四、已确定的事实

| # | 陈述 | 级别 | 证据 |
|---|---|---|---|
| 1 | 污染的 `content` 由服务端返回，客户端原样收到 | 实测级 | 裸 `requests`、`stream` 两态、`temperature: 0` 均复现；无本地解析逻辑参与 |
| 2 | 触发与输出长度无关（长文本 16/16 干净），与"短问候"高度相关 | 实测级 | §三 组 3–5 |
| 3 | 污染是**定点插入**，位置集中在 `"How can"` 之后 | 实测级 | §二 全部 13 条样本，插入点一致 |
| 4 | 污染同时出现在 `content` 与 `reasoning_content`；`content` 更显眼，`reasoning_content` 的插入表现为词内/词间粘连（`concisI'll`、`concisimportantly`、`what theydiff`） | 实测级 | §二 的样本与验证跑 |
| 5 | 至少三种内部文本会漏进 `content`：思考通道（`## Thinking`）、安全护栏（`<ds_safety>`）、HTTP 错误页（`302/404 Found`） | 实测级 | §二 #8–#11 |
| 6 | 相同请求下 `deepseek-v4-pro` 未复现 | 实测级 | §三 组 2、11；仅覆盖问候与 pong，长文本/工具未测 |
| 7 | 服务端是 DeepSeek 自有设施，不是本地代理 | 实测级 | TLS `subject CN=api.deepseek.com`、issuer `TrustAsia DV TLS RSA CA 2025`；响应头 `Server: openresty`、`x-ds-trace-id`、`EO-LOG-UUID`、`EO-Cache-Status: MISS` |
| 8 | `logprobs` 与污染文本自洽 | 实测级 | §三 的 token 序列与 content 完全对应 |
| 9 | 别名 `deepseek-chat` 实际服务的是 `deepseek-flash` | 实测级 | 响应 `model` 字段 |

**注意 #8 的边界**：它只说明"服务端返回的文本与它自己的 logprobs 一致"，**不能**说明这些 token 是模型真正采样出来的——服务端完全可以从最终文本反推出 logprobs。见 §五。

## 五、机制假设（全部为推断级，未证实）

按与现有证据的吻合度排序，**没有一条能被证实**，因为看不到服务端内部。先要区分**两类异常**，它们未必是同一个原因：

- **A 类：词内/词间的单点粘连**——`p`、`Dr`、`E`、`Ch`、`ind`、`名`、`concisI'll`、`concisimportantly`。形态是"本该出现的 token 被替换/插入一个陌生 token"，且 `content` 与 `reasoning_content` 都中招。
- **B 类：整段异文本**——`<ds_safety>[用户未成年]否…`、`## Thinking`、`# 302 Found`、`# 404 Not Found`。形态是"另一个通道的完整片段被拼接进来"。

1. **A 类最可能是解码路径的 draft/推测解码对齐错误（与证据最吻合）**：定点、单 token 级、跨两个通道一致——这三点都指向"候选 token 与已验证 token 的边界算错了"，而不是输出阶段的文本拼接。`# 302/404 Found` 可能来自被混入的另一条自回归轨迹，也可能是 B 类。
2. **B 类最可能是多通道合流/隔离失效**：答案通道、思考通道、安全护栏通道共用一条输出流水线，短回复走了快速路径（少步、模板化收尾），边界判断出错。`<ds_safety>` 与 `## Thinking` 直接漏进 `content` 是硬支撑；`#12` 里模型自己说"抱歉，那是跑偏的念头"也符合"答案里混进了别的通道文本"。
3. **边缘节点/网关拼接**：`302/404` 是 HTTP 语义，容易让人联想到网关把自己的错误页拼进了响应。但 `EO-Cache-Status: MISS`、TLS 正常、且 `logprobs` 与文本自洽，这条证据较弱。
4. **分词/反分词错位（本地或服务端）**：被 `logprobs` 对齐这一事实削弱。若文本与 logprobs 由同一份数据生成，则该假设不成立。

**为什么"短问候"更容易中招（推断）**：这类回复几乎不需要推理，可能走了一条与长回答不同的服务端路径（缓存、模板补全或单步快速通道），恰好绕开了正常的通道隔离与校验逻辑。这一点无法从外部验证。

## 六、调查过程中的四次误判

记录在这里，是因为它们比结论更能说明"看数据"和"以为看懂了数据"的区别：

| 初版断言 | 被什么推翻 | 成因 |
|---|---|---|
| 「是 `thinking: {type: enabled}` + `reasoning_effort` 这组参数引起的」 | 组 8（去掉 system）与组 6（只带思考参数之外的默认形态）照样乱；参数全去掉的 `"Hello"` 也乱 | 第一次复现恰好用了原 payload，把相关当成了因果 |
| 「与输出长度正相关，短输出没问题」 | 海洋那组 16 次全部 80–175 token，0 乱；而 13 个 token 的问候乱了一半 | 拿 `pong`（1 token）与 `Hello`（约 10 token）对比，长度是混杂变量 |
| 「是客户端解码/SSE 重组的问题」 | `stream: false` 复现，裸 `requests` 复现 | 先入为主：手上正在读流式协议，看到乱码就往解析层归因 |
| 「思维链不受影响，污染只出现在 `content`」 | 写进本文档之后的验证跑就抓到 `concisimportantly`；回看早期样本，`concisI'll`、`what theydiff` 早已存在 | 只截取 `reasoning_content` 的前 120 字符，且默认"读得通 = 没被污染"——但词内粘连不破坏可读性 |

另有一次检测器自身的错误：`"Hi"` 那组只有 `Hello` 开头的白名单，把合法的 `Hi!` 回复记成了污染。**自动化判定的白名单必须覆盖全部合法形式，否则统计出来的是检测器的毛病。**

## 七、对 Herald 的直接含义

以下是设计输入，不是方案选择（方案归 `docs/decisions/`）：

1. **`content` 与 `reasoning_content` 都必须当作不可信字节流。** 它们不等于"模型说的话"：可能包含内部护栏标记（`<ds_*>`）、通道标题（`## Thinking`）、其他通道的片段，甚至 HTTP 错误页文本；思维链还会出现词内粘连，**读得通不代表没坏**。
2. **`finish_reason: "stop"` + 空 `content` 是真实存在的组合**，本机抓到过。只按 `finish_reason` 判定成功会静默吞掉失败。
3. **记录 `response.model`，而不是 `request.model`。** `deepseek-chat` 被静默映射成了 `deepseek-flash`；审计与复现都依赖实际模型名。
4. **同名字段类型不稳定**：`logprobs` 出现过字符串 `"None"`，`reasoning_content` 时有时无，`prompt_tokens_details` 有时整体缺席。适配器的解析必须对"字段存在但类型不对"做防御，不能只做 `if key in obj`。
5. **长度不是失败率的代理指标。** 本机数据里 1 token 与 175 token 的输出都 100% 干净，10 token 的问候却有六成污染。任何"短回复就不用校验"的优化都站不住。
6. **短回复的失败率差异对测试夹具是好事**：这批原始响应可以直接做成 `ScriptedAdapter` 的故障样本（通道泄漏、空 content、类型错误各一），比手写的假响应更真实。

## 八、未验证与待补

1. **机制本身**。§五 四条假设没有任何一条被证实；没有服务端日志、没有同批请求的服务端 trace（响应里的 `x-ds-trace-id` 是唯一线索，但无法自行查询）。
2. **触发率的稳定性**。全部数据来自 2026-11-30 一个时间窗内的约 180 次请求（其中计入 §三 矩阵的为 117 次，其余为零散验证跑，未逐条列账）；换时段、换区域、换 EdgeOne 节点后是否一致，未知。
3. **是否与账号/配额/地区相关**。只有一个账号、一个出口 IP。
4. **只测了问候与两句确定性短答**。多轮对话、长 system 提示、工具调用、图片输入（`input_modalities` 声称支持）全部未测。
5. **`deepseek-v4-pro` 只覆盖了问候与 pong**。它在长文本、工具调用、流式下的表现未验证——"v4-pro 干净"不能外推。
6. **流式的 chunk 级结构没有逐帧分析**。只比较了拼装后的全文，没有看插入是发生在单个 delta 内部还是跨 delta。
7. **`logprobs` 是否由最终文本反推**，无法判断。这是 §五 假设 4 能否成立的关键，也决定了"生成侧 vs 传输侧"的归因。
8. **最初那份响应快照（`core_agent/resp.json`，现已删除）里的 LangGraph 片段未能复现**。后续约 180 次请求中，`StateGraph`/`add_m3ssages`/`LangGraph` 等标记 0 命中。它可能是更早一次污染的残留（与本篇同类现象，但插入物不同），也可能是别的原因；只有一份样本，不构成结论。
9. **`thinking: {type: "enabled"}` 是否被接受**。`reasoning_content` 有值，但默认也会返回思考内容，无法区分"参数生效"与"参数被忽略"。`reasoning_effort` 的 `low/high/max` 是否真的改变行为，未测。
10. **没有对照其他 OpenAI 兼容端点**。不清楚这是 V4.1-Flash 独有，还是该 API 兼容层的通病。

## 九、材料与复现

- **原始请求脚本**：`experiments/deepseek-content-corruption/probe.py`（作者所写，即本次调查的起点；调查时位于仓库根的 `core_agent/`，2026-11-30 随仓库整理移入实验室）。调查用的对照脚本共 6 个，位于本机 `%TEMP%\herald-probe\`，**未入库**（临时目录，随时可能被清理）。如需复现，请求形态就是 §三 表头那一行，不依赖任何私有代码。
- **原始响应样本**：`core_agent/resp.json` 已删除（调查结束后随目录整理清理）。现存的一手材料是 §二 的 13 条逐字摘录与 §三 的统计；那份含 `logprobs: "None"` 与 LangGraph 片段的完整快照**不可再取**。§二 的样本摘自当次会话的终端输出。
- **脱敏说明**：API key 不写入本文档，也不写入任何入库文件；`experiments/deepseek-content-corruption/.env` 已在根 `.gitignore` 的忽略范围内。调查中已把该探针里硬编码的明文 key 改为从环境变量 / `.env` 读取（当时该目录尚未被 git 跟踪，历史里没有该 key）。
- **服务端线索**：响应头 `x-ds-trace-id: 7d61a3df…`、`EO-LOG-UUID: 6370807…`（截断记录，完整值不再保留——单次请求的 trace 已无法回溯，保留也无用）。
