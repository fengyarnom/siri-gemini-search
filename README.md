# Siri Gemini 联网试用版

为 [siri-llm](https://github.com/githubdulong/Script/tree/master/BabyBackup/siri-llm) 1.6.2 的 Siri 普通问答增加 Gemini 原生 Google Search Grounding。

**v0.2.0：联网和绘图可同时启用，无需切换。** 当前版本已通过 20 项离线检查，包括 Surge / Shadowrocket 环境模拟、多轮追问、搜索与绘图工具共存、图片缓存和 API 错误。此版本尚未使用真实 API 或真机验证。脚本不包含 API 密钥。

## 安装

先保留现有正常工作的模块，然后在代理工具中导入：

```text
https://raw.githubusercontent.com/fengyarnom/siri-gemini-search/main/Siri.Gemini.Search.sgmodule
```

同一时间只启用一份 Siri 模块，避免重复匹配。沿用已经安装并信任的 MITM 证书。

打开原项目设置面板（iOS 设置 → 千问 → 反馈与申诉），确认：

- 对话服务商选择**内置 Gemini**。
- 模型填写 `gemini-4-hydrogen`。
- 使用自己的 Google AI Studio 官方 API 密钥，仅在本机填写。
- 需要画图时，选择你原来能用的绘图服务商和绘图模型并保存；联网仍然可用。不画图也可以正常搜索。
- 最多等待可先设为 90 秒。

本地保存的设置会覆盖模块默认值，所以导入后仍需确认。模块其余脚本沿用上游远程地址。

如果你已经安装了原模块，也可以只将 `SiriLLM.request` 那一项的 `script-path` 换成下面的地址，其余参数保持原样：

```text
https://raw.githubusercontent.com/fengyarnom/siri-gemini-search/main/SiriLLM.request.search.js
```

保存后更新或重新加载脚本，避免使用缓存的原版。远程订阅可能覆盖本地修改，必要时复制为本地模块。

## 测试联网

在 Siri 中问：

> 请搜索今天的科技新闻，给我两条并附来源。

实际响应包含搜索记录时，回答末尾会标记“已联网搜索”，并附 API 返回的来源网址；没有搜索记录时会标记“本次未触发联网搜索”。搜索由模型自行决定，并非每次必搜。

设置面板的“测试连接”仍然使用原版脚本，不能用来证明联网补丁已经生效。

## 范围和限制

- 内置 Gemini 的 Siri 普通问答同时声明 Google 搜索和已配置的绘图函数；由模型按请求选择工具。
- Google 的内置工具与函数调用组合为 Preview 功能，当前以 `gemini-4-hydrogen` 为目标；其他型号需要自行确认是否支持。
- 绘图函数返回后直接交给原项目的图片生成和缓存流程，不额外把图片工具结果回传给对话模型。
- 写作工具、视觉智能和其他对话服务商保留上游处理。
- API 错误直接显示在 Siri 中，不会偷偷降级为普通回答。
- 来源列表不等于逐句引用；链接能否点击取决于 Siri。
- 尚未在 Siri 内渲染 Google Search Suggestions HTML 卡片。适配器保留该元数据，但原有 Siri 响应无法直接显示；对外作为正式产品发布前还需补齐展示并核对 Google 的展示要求。
- 搜索可能产生额外费用，查看 Google AI Studio 用量和 [Google 官方搜索文档](https://aistudio.google.com/docs/google-search?generate-content=true)。
- 续聊沿用原项目的本地缓存和过期机制。

## 更新到 v0.2.0

更新模块并重新下载请求脚本。模块中的请求脚本地址带 `?v=0.2.0`，用于区分旧版缓存。无需改 API 密钥；可以把绘图重新设为原来能用的服务商。

## Siri 唤起方式

当前脚本是在 Siri 已经选择千问入口并发出请求后才接手，不能在该环节更改系统的唤起词。自定义称呼需要另做快捷指令调用流程，不是简单重命名模块即可实现。

## 恢复原版

关闭本模块并重新开启原模块；或者把 `SiriLLM.request` 的脚本地址改回：

```text
https://raw.githubusercontent.com/githubdulong/Script/master/BabyBackup/siri-llm/dist/SiriLLM.request.js
```

更新或重新加载脚本即可。

## 源码和验证

需要 Node.js 20 或更高版本，无需安装依赖：

```sh
node work/build-search.mjs
node work/test-search.mjs
```

`work/gemini-search.mjs` 是可读适配器；构建脚本对原始打包文件 SHA-256 做校验，再替换固定入口。**补丁不能直接套到未来版本的压缩文件。** `validation.json` 记录离线验证范围。

原始文件 SHA-256：

```text
06c59f4b84621067b23024a81a4a74660523df3711026cd2833b68275bff7795
```

## 许可与来源

原项目作者 baby，备份维护来源为 githubdulong/Script，采用 MIT 许可。本次适配代码亦按 MIT 提供。

打包脚本包含 `@nsnanocat/util`（Apache-2.0），保留的通知和许可证见 `licenses/`。
