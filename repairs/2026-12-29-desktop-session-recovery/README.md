# Desktop 长会话恢复与会话移动修复（2026-12-29）

本目录是一次已完成恢复工作的增量归档，不替换仓库中原有六个实验项目，也不是一键安装包。适用基线为 Windows Desktop、DSH **0.4.0-rc.1**、工作区存储 **v3**、会话日志 **v4**。

## 状态总表

| 项目 | 最终状态 | 材料 |
|---|---|---|
| `_no-cwd` 原会话恢复 | 两条原件恢复，原 ID 与已有事件保留；未追加结束事件 | [离线恢复脚本](offline-recovery/session-guard.py) |
| 会话管理器 v3 路径解析 | 已应用；真实跨工作区移动后验收通过 | [最终补丁](session-manager/workspace-v3.patch)、[辅助函数](session-manager/workspace-path.mjs) |
| 工作区列表未声明 `registry` | 已复现 ReferenceError 并修复，包含在最终补丁 | [投影回归](session-manager/projection.test.mjs) |
| OPS 过滤掉官方插件管理工具 | 已修复；官方管理工具实际恢复，之后完成真实安装 | [补丁](ops-manager-tools/preserve-manager.patch)、[回归](ops-manager-tools/preserve-manager.test.mjs) |
| 长会话原生压缩及回复 | 已实测成功，不以静态测试代替 | [脱敏验收数据](evidence/results.json) |
| WCU 拒绝访问 DSH 自身 | 单独调查，不以移动成功冒充拒绝问题已修复 | [策略调查](WCU-POLICY.md) |
| 早期压缩草稿、同名加载目标误判 | 未采用或已撤回 | [未采用方案](rejected/README.md) |

## 1. 离线原件恢复的边界

`offline-recovery/session-guard.py` 专用于已经掉入 `_no-cwd`、工作区 v3 中仍有唯一归属的根会话。默认只扫描/预演；必须人工确认会话离线并关闭其标签页后，才能用明确的会话 ID 与当前 SHA-256 指纹执行 `--repair-offline`。它拒绝重复工件、额外文件、缺失目标目录、模糊环境、多资源环境以及非支持的路径编码。

脚本先保存并逐字节核验原日志和工作区记录，首帧只重写头行，后续压缩事件帧原样保留；只有确认是可安全收束的中断 turn 才追加结束事件。本次两个实际恢复案例分别保留 **52,804** 与 **2,876** 条事件，追加数都是 **0**。备份不进入本仓库。

它不是通用日志修复器，也不应替代可用的宿主移动接口。不可根据标题或“可能是误删”恢复用户主动删除的会话；本次用户确认删除的一条会话没有重建。

## 2. `dsh-session-manager@0.8.5` 的 v3 路径兼容

v3 workspace 不再直接携带 `path`；它以 `defaultEnvironmentId` 指向环境。正确路径来自 `registry.environments.mainDirectory(defaultEnvironmentId)`。仅对无环境 ID 的旧记录回退 legacy `path`；存在环境 ID 但无法解析时必须拒绝，不能用陈旧路径继续移动。辅助函数同时拒绝空值、NUL 与非绝对路径。

最终补丁还覆盖列表投影、按路径去重、归属补全与真正移动入口。早期补丁把 `workspaceDirectory(registry, entity)` 放入列表却漏了局部 `registry`；独立审查发现后先复现，再修正。这里归档的是**已经合并该修正的最终补丁**，不是旧的半成品候选。

应用前先备份并确认包版本/指纹；在包根对补丁做 `git apply --check`，并把辅助函数放到 `lib/compat/workspace-path.mjs`。之后通过官方插件管理入口重载对应 row，不擅自重启 DSH 或电脑。

真实移动由用户在现有界面执行；助手只读核验：移动前目录提示、移动后 `workspace-root/change`、日志头 cwd、实时会话查询和 v3 环境目录一致，源工作区已移除，目标工作区唯一归属，同 ID 在全部 cwd 下只有一份日志。25 条事件序号连续，Zstandard 首帧仅头行。没有移动前副本，所以不宣称做过移动前后逐字节比较。

## 3. OPS 官方管理工具过滤修复

DSH 自带预设本来已经声明 `@deepseek-ai/dsh-plugin-manager/tools`，并保留 `profileContext` 条件；dsh-ops 的 `COMPACT_PLUGIN_DROP` 却把该行丢弃。补丁只删除 drop 列表中的 `tool-plugin-manager`，不更改权限、profile 条件或其他过滤项。用户按正常流程重开应用后，真实 `plugin_manager` 出现并成功安装 Live Compact。

官方 CLI 的只读帮助可用，但管理 Desktop 时明确返回 `profile "desktop" is managed exclusively by the Electron application`。没有绕过它，也不把不同 profile 或私有安装接口当替代。以后应走 Desktop 自带管理器。

## 4. 依赖源与安装

当前镜像缺少某个已发布的消息插件版本；只在公开的 profile `pnpm-workspace.yaml` 增加 `registry: https://registry.npmjs.org/`，保留完整备份。没有读取被拒绝的凭据文件，没有关闭供应链检查、删除 lockfile、降级依赖或添加版本豁免。

Live Compact 固定安装 **1.3.5**，官方管理工具返回 `application: applied`、包管理退出码 0、供应链校验通过；实际插件行与压缩工具出现才视为运行态证据。只有 `applied` 才代表无需再次重启；其他返回必须按 `nextStep` 处理。没有叠加竞争压缩引擎。

## 5. 修正真正使用的预设内摘要实例

关键教训：创建时的 `header.agentPreset` 不等于最新选择。原会话 seq4 选择 Cordis，seq2521 已切为 OPS；最初去改 Cordis 因而改错目标。应读取 `agentPresets.presetForSession(session)`、`composedPreset(agent.ctx)` 和持久化 `agent-preset/selected` 事件互相验证，不切换已开始会话的锁定预设。

根级参数保存也不等于既有隔离实例生效。应通过 `agentPresets.serviceFor(agent, "compaction")` 定位真实实例，再核验 `engine.config`。目标实际使用 `SpineCompactionEngine`，其 module 是 `dsh-live-compact`、entry ID 是 `compaction-basic`。

最终在 OPS 实际声明片段保存独立摘要策略。示例见 [root-policy.example.yml](compaction/root-policy.example.yml) 与 [ops-compaction.example.yml](compaction/ops-compaction.example.yml)；其中模型别名必须换成已有且获授权的通道。实际验证的 Flash 摘要模型目录窗口为 1,000,000，默认推理关闭；输出上限 65,536、最低摘要空间 32,768、摘要省略重试与压力恢复有界。普通对话模型不被更换。对窗口或代理上限不应虚填。

已有实例只更新 volatile 引用后，Live 的静态 `engine.config` 仍可能保留旧快照。本次在确认目标空闲、归属正确后，经 Loader `Entry.update` 与 `Fiber.update` 正常重新构造，再读真实配置确认，不直接改引擎私有状态或用低层 `recompose` 绕过预设锁。生成片段在升级/重新生成时可能被覆盖，届时应复查原生解析回归；这不是永久跨版本补丁。

## 6. 真正验收与临时工具收尾

保存最新原件备份后，只做一次四分钟上限的 `compactNow`。原会话估算输入从 **1,004,933** 降到 **73,128**，surface 节点 664→10；成功 `compaction/summary` 与无错误 `compaction/end` 已落地。随后只发一次不调用工具的完整句子测试，收到“已恢复，可以正常回复。”，记录输入 78,093、输出 39 token，正常 turn 结束。

[临时助手源码快照](compaction/runtime-repair-assistant.archived.js.txt) 已将会话 ID 换为合成值，仅作研究记录：它含调试期间的失败 `configure` 路径及已撤回模块名，不是生产 bundle，不能直接安装。当前实际助手已禁用，自有空闲句柄已释放；不得重新激活后盲目重放摘要。完整原始历史、备份、模型思考与机器 profile 不上传。

估算 tokens 不等于账单 tokens；摘要不是无损记忆，需保留原件回读。本次没有对所有历史事实做完整回忆基准，也没有承诺所有模型线路永不失败。

## 7. 验证与回退

本次归档会重新验证补丁可应用性、已安装产物指纹、路径辅助函数、真实列表投影、OPS 管理工具过滤、OPS 原生声明解析和废弃实验已知限制。具体命令与本次执行结果见 [VALIDATION.md](VALIDATION.md)。这些离线回归不调用模型、不访问 DSH 私有 HTTP，也不移动任何原会话。

回退时按记录恢复对应版本原文件并通过官方插件管理器重载，勿覆盖后续修改；恢复脚本产生的备份只能在明确确认目标和当前状态后使用。不要重新恢复用户主动删除的会话。

## 公开来源

- [Live Compact](https://github.com/Tranquillitatis-Lab/dsh-live-compact)：版本兼容与原文归档边界。
- [DSH 0.4.0-rc.1 压缩文档](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.4.0-rc.1/packages/compaction/compaction-basic/README.zh.md)：摘要模型、最低输出空间和失败边界。
- [讨论 14342](https://github.com/deepseek-ai/deepseek-harness/discussions/14342)、[8687](https://github.com/deepseek-ai/deepseek-harness/discussions/8687)、[7214](https://github.com/deepseek-ai/deepseek-harness/discussions/7214)：相关公开复现，不把旧版二进制补丁直接套到当前宿主。
