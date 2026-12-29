# 验证与可复现边界

## 本次重新执行结果

| 检查 | 结果 |
|---|---|
| 会话管理器补丁 `git apply --check`、应用及语法 | 通过，仅作用于原件备份的隔离副本 |
| 合并补丁产物 SHA-256 | 精确等于实际安装最终文件 `5a48bb8741cbcc18fff75539cf5d333e44ab95492e00c2f8c89057f275ab3a15` |
| OPS 工具过滤补丁可应用性及语法 | 通过，仅作用于隔离副本 |
| OPS 补丁产物 SHA-256 | 精确等于实际安装最终文件 `4d3ee705931277350e2ec9e3b53ea3afe04fe3573c87cf365a4a487470417575` |
| v3 / legacy 路径与非法路径拒绝 | 通过 |
| 从最终入口提取真实列表投影的 VM 回归 | 通过；早期代码曾稳定复现 `ReferenceError: registry is not defined` |
| 官方管理工具 row、原 profileContext 条件、PTC 与顺序保留 | 通过，冻结输入验证未变 |
| 已安装 OPS 原生声明解析及专用摘要配置 | 通过，使用安装版宿主解析器 |
| 废弃 long-session-guard 限制回归 | 确认成功压缩后仍阻止继续切块；不作为恢复通过 |
| 离线恢复 Python 语法 | 见本次测试记录，不执行原件恢复 |
| WCU 自宿主拒绝 | 只读源码确认 intentional-control；未执行放行或重试 |

## 无模型离线检查

在本目录运行；`MANAGER_ENTRY` 与 `OPS_REGISTER` 必须指向对应版本的完整已安装包，不能只给一个缺少相对依赖的孤立文件：

```sh
node session-manager/path.test.mjs
node session-manager/projection.test.mjs "$MANAGER_ENTRY"
node ops-manager-tools/preserve-manager.test.mjs "$OPS_REGISTER" < ops-manager-tools/preset.fixture.json
node rejected/long-session-guard-limit.test.mjs
```

两个补丁应在各自包根先做可应用性检查。归档不会自动应用它们：

```sh
git apply --check /absolute/path/to/session-manager/workspace-v3.patch
git apply --check /absolute/path/to/ops-manager-tools/preserve-manager.patch
```

会话管理器补丁还需归档中的辅助函数放到目标包 `lib/compat/workspace-path.mjs`。实际修改前必须备份并确认原件指纹，升级后的不同文件不能盲套。

OPS 原生生成回归需安装版 `DSH_INSTALL_DIR` 和 `DSH_NODE_EXECUTABLE` 运行环境（Desktop 自带 Electron Node，不是随机全局 CLI）：

```sh
ELECTRON_RUN_AS_NODE=1 "$DSH_NODE_EXECUTABLE" compaction/ops-generation.test.mjs "$OPS_REGISTER" "$OPS_FRAGMENT"
```

该回归只解析声明，不注册 live Agent、不调用模型、不安装或启用 bundle。临时修复助手源码以 `.js.txt` 归档，没有可激活的 package/bundle 声明。

## 真实验收不是这些单测的替代品

本次真实压缩及完整回复、用户真实移动后的持久化交叉核验，使用的是本机已保存的运行记录。公开数据见 [evidence/results.json](evidence/results.json)，只保留指标、断言和版本，不含日志正文、会话 ID、账户凭据或机器 profile。移动前没有单独采集副本，不能声称逐字节前后比较。

## 发布审查

仅暂存本次修复目录和根 README/MANIFEST 的追加段落。发布前检查差异、链接、空白错误、JSON 格式、真实会话标识/用户目录/凭据模式，并核对远端提交 SHA 与本地一致。原有六个归档项目和历史提交记录不改动。
