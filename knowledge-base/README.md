# 《三角机构》核心规则知识库

**模块范围：**本目录的规则摘要只属于 `ta` 模块（《三角机构》）。CoC7 模块“直面深渊”由用户于 2026-11-14 新增，其来源、建卡约定与表格映射见 [coc7/README.md](coc7/README.md)。不将 CoC 机制混入本目录的三角机构规则摘要。

版本：`0.1` · 整理日期：`2026-11-05` · 上游：中文 `v22` / `7f6d52f`。

**2026-11-13 来源优先级更新：**用户指定[小侠语雀译本](https://www.yuque.com/xiaoxia-heb1e/xxtrpg/86720628724adf022478010a56b00b7d)为平台档案及展示术语的首要来源，快照见 [sources/yuque-xiaoxia](../sources/yuque-xiaoxia/README.md)，新编号为 `YQ.xxx`。旧 `TA.xxx`／`VAULT.xxx` 的原稿、哈希和历史研究保留，不伪装成新译文的证据。下述 00–09 摘要仍是旧基线研究；采用新译文、用户已确认的桌规与产品安排时，以各自的新来源记录为准，不因换译名自行改变数值或结算逻辑。当前术语对照见 [terminology.json](data/terminology.json) 与[迁移说明](../docs/terminology-migration.md)。

这是一份供后续跑团平台设计、规则查阅和实现使用的知识库。内容以中文 Markdown 母稿为事实依据，采用归纳表达；具体能力的完整触发条件、失败后果和特殊覆盖，仍须回查原文。

## 阅读导航

| 文件 | 内容 | 阅读范围 |
| --- | --- | --- |
| [00-overview.md](00-overview.md) | 游戏结构、世界设定、规则边界 | 玩家基础 |
| [01-dice-and-resources.md](01-dice-and-resources.md) | 6d4、QA、力竭、三重升华、请求机构、伤害 | 玩家基础 |
| [02-character-creation.md](02-character-creation.md) | ARC、27 个初始选项、关系与建卡步骤 | 玩家基础 |
| [03-missions-and-resolution.md](03-missions-and-resolution.md) | 任务循环、报告、奖惩与直接冲突 | 含首次任务后规则 |
| [04-growth-and-relationships.md](04-growth-and-relationships.md) | 时间、轨道、连接、补给与退休 | 首次任务后 |
| [05-gm-toolkit.md](05-gm-toolkit.md) | 混沌效果、异常设计、松散端、天气事件 | 总经理 |
| [06-playwall.md](06-playwall.md) | 解锁与成长机制、隐藏骰、信息权限 | Playwall 剧透 |
| [07-vault-guide.md](07-vault-guide.md) | 12 项任务结构与平台内容模型 | 任务集剧透 |
| [08-platform-design.md](08-platform-design.md) | 需求、领域对象、实现顺序、人工裁定边界 | 开发研究，含剧透 |
| [09-open-questions.md](09-open-questions.md) | 翻译缺口、规则歧义、尚未完成的研究 | 开发研究，含剧透 |
| [READING_LOG.md](READING_LOG.md) | 实际阅读范围与后续清单 | 开发研究 |
| [SOURCE_INDEX.md](SOURCE_INDEX.md) | 358 个来源单元的固定版本链接与行号 | 全书剧透 |

## 使用原则

1. **规则事实**：能够定位到当前上游母稿的条文或示例。
2. **推导**：由上述条文计算或归纳得出，须说明适用范围。
3. **设计建议**：供平台实现讨论，不能冒充原书规则。
4. **待核**：来源遮挡、翻译不一致或规则没有交代的部分，保留总经理裁定，不擅自补成规则。

每节末的 `TA.018` 等是来源 ID。来源 ID 对应 [source-index.json](data/source-index.json) 中的文件、原文行号、印刷页及固定提交链接；`VAULT` 表示《密库》。同一 Playwall 代码可能跨多个来源单元，例如 `D4`、`W8`，不能假设代码与文件一对一。

**页码区别：**母稿的“源 PDF 页码”指其翻译所依据的原始英文 PDF；“印刷页码”是原书页面标号。仓库另附中文阅读版 PDF（主书 497 页、《密库》209 页），不能直接拿母稿源 PDF 页码去跳中文 PDF。

## 可读取数据

- [source-manifest.json](data/source-manifest.json)：仓库、提交、源文件 SHA-256 和版本。
- [source-index.json](data/source-index.json)：两本书全部来源单元和标题索引，不复制正文。
- [arc-catalog.json](data/arc-catalog.json)：9 异常、27 初始能力、9 现实、9 职能及 QA 选项。
- [core-rules.json](data/core-rules.json)：核心常量、规则条目、证据与未定事项引用。
- [resolution-examples.json](data/resolution-examples.json)：规则实现的预期结果示例。首版已用其中不含 QA 改骰的普通 6d4 案例验证基础计算；其余案例仍是后续实现依据，不表示高级规则已经自动化。

默认查询不会返回未解锁 Playwall。需要核对剧透资料时显式使用 `--scope gm`、`--unlock H4` 或 `--scope all`。数据文件本身是本地开发资料，包含完整索引，不直接分发到客户端。服务端已提供按个人授权代码鉴权的正文服务，仅返回该代码的完整片段；开发服务器也禁止直接下载原稿与知识库。

## 来源与署名

原作：*Triangle Agency: The Tabletop Roleplaying Game*，Caleb Zane Huett、Sean Ireland，Haunted Table；任务集：*The Vault: Missions for Triangle Agency*。中文来源：[p33333333333333l/triangle-agency-zh](https://github.com/p33333333333333l/triangle-agency-zh)。本项目所作变更为重新组织、规则归纳、来源索引与平台研究，不是官方规则修订。

沿用上游对其有权授权部分的 CC BY-NC-SA 4.0 范围与限制，保留 [LICENSE](../sources/triangle-agency-zh/LICENSE) 和 [NOTICE](../sources/triangle-agency-zh/NOTICE.md)；第三方权利边界不因本知识库而扩大。
