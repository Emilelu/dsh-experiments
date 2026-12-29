# 未采用与撤回的方案

这些材料是失败边界记录，不是可安装的修复推荐。

| 方案 | 实际状态 | 原因 |
|---|---|---|
| 简单 `dsh-long-session-guard` | 未安装，默认禁用 | 成功前缀压缩后仍被 blocked 集合阻止再次切块，不是连续多段救援；真实审核测试可复现 |
| 新 ID 的 `cordis-guarded` / `ops-ptc-guarded` 配置包 | 只静态验证，未安装 | 已开始会话的预设锁不允许将新 ID 当原会话的无缝恢复；后改用实际原预设实例 |
| 同 ID Cordis 完整声明覆写 | 曾保存并核对，但不是实际目标，已撤回 | 目标后来已选 OPS，不能只看初始头部 |
| 透明 `summary-engine` wrapper | 曾构建语法检查，未对真实目标生效，已撤回并删除 | 原因是诊断目标错了，不是 Loader 裁字段；不应继续叠加适配 |
| ConfigEditor 编辑派生预设条目 | 失败，没有策略成功提交 | 返回 Configuration entry is no longer available；不能将失败当成功，不能直接私改引擎状态 |
| 旧 length-stop-overflow / dsh-compact | 未安装 | 发布版依赖旧宿主 API，未覆盖本机 0.4.0-rc.1 |
| Live Compact `repair-v4` | 未执行 | 只修其特定历史日志问题，不是通用救援 |

`long-session-guard-limit.test.mjs` 的通过只意味着确认了上述缺陷，不意味着该实验恢复成功。原 guarded 配置大块复制了预设，本次不重复发布完整宿主源码，只保留选择结论和可复现的最终修复。
