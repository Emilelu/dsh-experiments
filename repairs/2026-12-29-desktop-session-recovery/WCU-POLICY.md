# WCU_POLICY_DENIED：DSH 自宿主保护调查

## 结论：intentional-control / unresolved

当前安装的 `dsh-computer-use-win@0.7.3` 明确禁止 WCU 浏览器操作访问 DSH 宿主端口。历史错误 `WCU_POLICY_DENIED: this address belongs to the DSH host.` 与这条保护一致，不是连接超时、普通审批或 Node/CLI 路径问题。

**本次没有解除该保护，也没有发现公开受支持的宿主放行设置。不能将这项写成已修复。** 调查只读取安装包源码和文档，没有再次访问历史或当前 DSH 地址，没有读取凭据，没有修改代码、配置、端口登记或权限。

## 已核实的调用链

源位置相对于发布包根目录（[npm 发布包](https://www.npmjs.com/package/dsh-computer-use-win/v/0.7.3)）；行号仅对应 0.7.3：

```text
mcp/policy.mjs:992             new-tab/address 被识别为导航入口
mcp/policy.mjs:5088-5103       set_value 导航先调用 classifyUrl；deny 直接返回
mcp/policy.mjs:5420-5432       本地地址有效端口命中 DSH host ports → deny
mcp/policy.mjs:5462-5472       assertBrowserUrl 先拒绝 deny；approved 只处理后续 ask
mcp/policy.mjs:488-494         请求检查层独立执行同一宿主拒绝
mcp/dsh-plugin.mjs:7633-7659    从注入的 webServer.port 登记宿主端口
mcp/settings-schema.mjs:15-115 公开设置未发现宿主豁免项
mcp/dsh-plugin.mjs:544-552     插件配置从公开设置生成，没有额外宿主例外开关
README.md:239-248             明示 Full Access 下仍有安全限制
README.md:295                 doctor 是环境连接诊断，不是解除宿主保护
```

拒绝发生在 `deny` 分支；普通 `approved` 不能把它改成 `allow`。因此 Full Access、重复审批、重启应用或盲目重试，不是已证实的解决办法。

## 可以做与不能做

- 可以：通过公开文档查清拒绝原因；对真正不属于 DSH 的目标若出现误报，收集脱敏版本、准确时间和正式诊断交维护者核验。
- 可以：使用宿主正式提供且独立授权的管理功能完成其支持的业务；人工在界面完成操作后，助手通过获准的只读接口验收持久化结果。
- 不能：删除或弱化硬拒绝、改写端口保护登记，或者换入口规避已拒绝的操作。
- 不能：伪造 owner 认证、提取凭据或把通用 HTTP/CDP/注入能力当作受保护宿主的替代控制通道。

本次真实移动验收由用户操作后通过日志和工作区记录完成。这解决了会话移动验收的业务依赖，**并没有让 WCU 获得访问 DSH 宿主的能力**。

## 误报判定的限制

历史 DSH 地址的端口后来发生变化，不足以证明历史拒绝是误报。调查没有读取当时的运行态端口登记快照；但历史目标在当时会话提供的运行信息中就是 DSH 本身，因而与预期保护吻合。没有证据支持把保护当作故障强行移除。

## 给维护者的问题草稿（未发送）

1. 0.7.3 对宿主端口的硬拒绝是否就是公开支持边界？若是，请在错误提示中明确说明“Full Access 也不能豁免”，并指向对应文档。
2. 若目标确实不是 DSH，但命中旧的端口登记，应提供哪一种正式、脱敏、不会泄露凭据的诊断信息以区分误报？
3. 对会话管理这类合法宿主业务，是否已有受权限检查和审计保护的原生 action/tool？应通过该正式能力提供支持，而非允许代理绕过通用浏览器保护。

此草稿没有被发布为 issue、消息或 PR；用户只授权了本仓库提交与推送。
