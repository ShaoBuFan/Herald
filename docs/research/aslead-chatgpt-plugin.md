# aslead-chatgpt 插件调查

> **证据层级声明**：本目录（`docs/research/`）的证据来自两个仓库的源码，不是论文；本篇的证据分三级标注——**代码级**（本仓库两个实现给出的契约，一手）、**页面级**（aslead.nri.co.jp 2026-11-22 抓取，一手）、**搜索级**（搜索引擎摘要，二手，仅作线索不作结论）。
>
> 调查日期：2026-11-22。调查动机：`pnpm dev` 依赖的 Mattermost 服务器不可达，需要弄清插件到底是什么、契约有多少已被如实仿造（`archive/02-typescript-codecli/src/dev/fake-mattermost-server.ts`；写作时在 `codecli/src/` 根，2026-11-30 移入 `src/dev/`，同日随项目归档）。

## 一、它是什么

**结论：一个非公开的私有 Mattermost 插件，找不到任何公开文档、源码或市场记录。** 以下是事实与判断的区分：

| # | 陈述 | 级别 | 证据 |
|---|---|---|---|
| 1 | 插件端点位于 `/plugins/aslead-chatgpt/` 路径下，宿主是 NRI aslead 云域下的一个 Mattermost 子域（**域名已按作者脱敏要求以占位符记录，不入库**） | **代码级** | 本仓库 `archive/01-python-chatcli/sdk/app/adapters/mattermost.py`、`archive/02-typescript-codecli/src/app/adapters/mattermost-model.ts`；旧仓库 GitHub 搜索索引亦显示过该宿主域名（缓存，现已随仓库消失） |
| 2 | `aslead.cloud` 是 NRI（野村総合研究所）「aslead（アスリード）」业务的云服务域；NRI 与 Mattermost 社有正式合作伙伴协议，Mattermost 在其产品支持列表中 | **页面级** | aslead.nri.co.jp 首页（2026-11-22 抓取）：「Mattermost社が提供する「Mattermost」のパートナー契約を締結しています」；产品列表含「ビジネスチャット Mattermost」 |
| 3 | 该插件是 NRI aslead 面向其托管 Mattermost 服务的私有 AI 聊天插件 | **判断**（非事实） | 由 #1+#2 推论：域名归属 + NRI 是 Mattermost 合作伙伴。没有任何一手材料直接描述这个插件本身 |
| 4 | 插件无公开文档/源码 | **页面级（否定性证据，范围有限）** | GitHub/通用搜索仅命中用户自己的仓库（现已 404）；未检索 Mattermost 官方市场（无账户，未验证，见 §五） |

**注意 #3 与 #2 的区别**：NRI 支持 Mattermost 是页面级事实；「这个插件是 NRI 写的」是推论。域名归 NRI 不等于插件代码出自 NRI——也可能是 aslead 的某个客户或集成商部署的。没有插件 manifest 或源码之前，此判断不升级为事实。

## 二、契约（代码级一手，两个独立实现交叉一致）

两个实现（Python chatcli、TypeScript CodeCLI）对同一插件的用法完全一致，可以视为**观测到的真实契约**：

### 端点

| 端点 | 用途 | 消费方 |
|---|---|---|
| `POST /plugins/aslead-chatgpt/{key}?requestTime={epoch_ms}&accessTeam={TEAM_ID}` | 对话主端点 | 两个实现的 `complete()` |
| `GET /plugins/aslead-chatgpt/checkUserShow?isKeyDown=false` | 用量/许可检查 | `/usage` 类命令（返回值仅作 JSON 打印展示，字段从未被解析） |
| `GET /api/v4/users/me` | Mattermost 标准用户 API（非插件） | `/user` 类命令 |

### 对话端点细节

- **`{key}` 是路由键，决定上游**。实测出现过两个：`sendMessageToLLM`（默认）与 `sendMessageToGemini`。选 Gemini 时追加 `&chatModel={MODEL_NAME}&enableWebSearch={true|false}`，其中 `enableWebSearch` 的取值规则是**模型名包含 "Flash Lite" 时为 true**（两个实现里都是这个字面启发式——它来自客户端对插件行为的观察，为什么这样设计是插件的未知内部逻辑）。
- **请求体是 `{role, content}` 数组**（不是 OpenAI 的 messages 对象、没有任何工具字段）。system 提示（含整个文本协议）由**客户端**装配后放在数组首位。Content-Type 是 `text/plain;charset=UTF-8`——不是 `application/json`，尽管内容是 JSON。
- **响应是 `{respMessage: string}`**：单字段纯文本，非流式。两个实现都在客户端做全量 JSON 解析，没有 SSE/分帧逻辑——**插件的对话端点不流式**（就这两个客户端所知）。
- **鉴权完全搭 Mattermost 会话的便车**：Cookie `MMAUTHTOKEN + MMUSERID + MMCSRF`、头 `X-CSRF-Token`、`X-Requested-With: XMLHttpRequest`、`Origin`。没有独立的 API key。这意味着插件受 Mattermost 标准会话/CSRF 机制保护，而 `requestTime` 参数更像防缓存/时间戳痕迹而非鉴权（判断）。
- **超时**：两个实现都用 240s——比普通 HTTP 调用长得多，说明真实上游（可能是慢的 LLM）曾经把请求拖到分钟级。

## 三、这个插件解释了文本协议为什么存在

插件只交换 `{role, content}`——没有原生工具调用、没有 thinking 通道、没有流式分帧。这就是仓库里整套「XML 风格文本协议」（`<action>`/`<final>` 标记、`<tool_result>` 信封、重试回灌）存在的**根本原因**：不是风格偏好，是对「只有纯文本进出」的传输端的适配。chatcli README 原话：「Mattermost 插件只交换 `{role, content}`，因此适配器内置一套 XML 风格协议」。

由此也可以看出插件的一个设计后果：**协议的合规压力全在客户端**（提示词装配 + 解析 + 自愈），服务端只是转发。这也是「按模型定制提示词」机制（`MODEL_PROMPT_PRESETS`）放在客户端而不是伪 API 的原因。

## 四、对 `fake-mattermost-server.ts` 的保真度对照

| 契约点 | 真插件（观测） | fake:mm | 保真 |
|---|---|---|---|
| 主端点路径与 query | `POST /plugins/aslead-chatgpt/{key}?requestTime&accessTeam[&chatModel&enableWebSearch]` | 同路径，query 不区分、key 任意 | ✅（key 语义未区分——fake 的后端由 env 决定） |
| 请求体 | `{role, content}` 数组 | 原样透传 | ✅ |
| 响应 | `{respMessage: string}` | 同形 | ✅ |
| 流式 | 无（就两客户端所知） | 非流式 | ✅ |
| `users/me` | Mattermost 标准 API | 返回伪造用户对象 | ✅（字段是编的，仅满足展示） |
| `checkUserShow` | 返回结构未知 | 返回 `{}` | ⚠️ 结构未知，恰好够用（消费方只打印） |
| 错误响应形状 | **未知**（无样本） | 500 + `{error}` | ⚠️ 编造的合理形状 |
| 鉴权 | Mattermost 会话 Cookie/CSRF | 不校验 | 刻意不仿造（调试工具） |
| 上游模型选择 | `{key}` + chatModel 参数 | env 的 `DEEPSEEK_MODEL` | 刻意不同（后台是 DeepSeek） |

## 五、未验证与待补

1. **插件源码与官方文档**：公开网络检索无命中。未检索 Mattermost 官方市场/插件列表（无账户）；如果它曾上架市场，记录应该在。
2. **`respMessage` 之外的字段**：两个客户端都只读这一个字段，真实响应里可能还有 usage、模型名、配额等——没有样本可证。
3. **错误响应形状**：HTTP 4xx/5xx 时插件返回什么、`respMessage` 是否还出现——未知。fake:mm 的 500+`{error}` 是编造的。
4. **`checkUserShow` 的返回结构与 `isKeyDown` 语义**：参数名暗示某种按键/配额状态机，纯猜测，无证据。
5. **`sendMessageToLLM` 背后的上游**：哪家 LLM、什么模型，客户端不可见。
6. **插件宿主对裸请求返回空回复的原因**：本机单次探测（2026-11-22，TCP/TLS 可建立但无 HTTP 响应）。可能是 WAF、要求特定头、或别的——一次探测不构成结论。宿主域名见 §一的脱敏说明。
7. **`ShaoBuFan/codeCLI` 旧仓库**：GitHub 搜索索引显示它引用过该插件端点，但现在 404（`gh repo view` 无法解析到）。仓库是删除还是转私有，未验证。搜索索引是缓存痕迹，属二手。

## 六、材料来源

- 本仓库：`archive/01-python-chatcli/sdk/app/adapters/mattermost.py`（742-774 行）、`archive/02-typescript-codecli/src/app/adapters/mattermost-model.ts`（128-213 行）——契约的代码级一手
- [aslead.nri.co.jp](https://aslead.nri.co.jp/)（2026-11-22 抓取）——NRI 归属与 Mattermost 合作关系的页面级一手
- WebSearch 结果摘要（aslead.cloud 流量/子域名信息）——搜索级二手，仅作线索
- 本机网络探测：插件宿主一次（HTTP 000 / empty reply）；`gh repo view ShaoBuFan/codeCLI` 一次（无法解析）
- **脱敏说明**：应作者要求（不在仓库携带敏感信息），插件宿主的完整域名不写入本文档；具体值仅存在于作者本地环境，重新探测时由作者自行提供。
