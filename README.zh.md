<div align="center">

[English](README.md) | [简体中文](README.zh.md)

</div>

# dsh-models

<div align="center">
  <img src="intro.png" alt="dsh-models 总览：三分区触发——推理层级、子代理路由、主模型选择" width="720" />
</div>

## 实际效果 / Actual UI

**推理层级 / Reasoning Effort**

<div align="center">
  <img src="zone-effort.png" alt="推理层级选择器：Off / Low / High / Max" width="720" />
</div>

**子代理路由 / Subagent Routing**

<div align="center">
  <img src="zone-subagent.png" alt="子代理模型选择器：按会话覆盖子代理模型" width="720" />
</div>

**主模型选择 / Main Model Picker**

<div align="center">
  <img src="zone-picker.png" alt="主模型选择器：搜索、供应商列、上下文窗口徽章" width="720" />
</div>

## 一句话

dsh 网页端的模型菜单——模型、思考强度、子代理用什么模型，都在输入框的模型座上点一下搞定。

## 这是什么

[ttmouse/dsh-model-picker](https://github.com/ttmouse/dsh-model-picker)
（v1.18.0 基线）的更名维护分支。上游把输入框模型座换成了搜索优先的弹窗；本分支保留这一点，并补上多模型日常使用的几个部件。

**三区触发按钮**，三个 concerns 三个弹窗：

| 区域 | 点击 | 弹窗内容 |
|------|------|----------|
| **左**（模型名） | 打开模型选择器 | 搜索框（自动聚焦）＋供应商列＋模型列表（含上下文窗口与视觉能力徽章） |
| **中**（子代理图标） | 打开子代理选择器 | 按会话覆盖子代理（depth ≥ 1）用的模型 |
| **右**（强度） | 打开强度选择器 | 可用的 reasoning-effort 档位 |

另有设置页「模型选择」卡片：选择器背景色、隐藏模型管理——与选择器实时联动。

## 来源说明

上游：[ttmouse/dsh-model-picker](https://github.com/ttmouse/dsh-model-picker)
（MIT）。本仓把包改名为 `dsh-models` 并维护增强构建（子代理路由、运行时模型
事实、设置卡片、中英双语、自定义背景色、主题可读性修复）。HTTP 路由
（`/api/model-picker/…`）与 `dsh.modelPicker.*` 存储键保留上游命名，旧偏好
（收藏、隐藏、子代理路由）无缝迁移。

## 安装

需要 harness ≥ 0.2.0-rc.1（在 0.2.0-rc.2 上实测，0.2.1-alpha.3 在跑）。

```sh
curl -fsSL https://raw.githubusercontent.com/taxueseek/dsh-models/main/install.sh | sh
# 重启 dsh web
```

等价手工操作：

```sh
dsh plugin --profile web add git+https://github.com/taxueseek/dsh-models.git
# 重启 dsh web
```

> npm 上的 `dsh-models` 是无关的第三方占位包——只许用上面的脚本或 git
> 命令安装。

## 兼容性

| dsh-models | Harness | 说明 |
| --- | --- | --- |
| 0.1.7 | **0.2.3-alpha.3（当前，在跑）** | 适配 React 19 客户端运行时（`^19.3.1`）、子代理路由迁移至 `agent/created` + `agent.model.select()`、列表二分窗口与预建搜索索引。 |
| 0.1.6 | 0.2.2-rc.1 | 设置卡片注册为独立 `settings.section`；模型事实只来自宿主 `llm` 服务。 |
| 0.1.5 | 0.2.1-rc.2 | 模型事实只来自宿主 `llm` 服务；无子进程、无外部 CLI。 |
| 0.1.4 | 0.2.1-alpha.3 | 列表虚拟化 + dim 刷新节流；座位与路由面不变。 |
| 0.1.0 | 0.2.0-rc.2（实测） | 与线上在跑的增强构建代码一致；客户端按官方版本座位表解析。 |

需要 Node.js ≥ 22.19。

在 0.2.2-rc.1 上实际验证过（本代码）：

- **座位有效**：`conversation.input.model`（输入框模型座位）与
  `settings.section`（设置壳自己的页面座位，由
  `@deepseek-ai/dsh-client-ui-settings` 声明）；用到的图标都在官方浏览器
  名册里。
- **已死座位不再使用**：`web-ui.plugin.item` 在当前宿主里没有任何消费方
  （`dsh-web-settings` 包已不存在），`settings.plugin.item` 在 alpha.2 已
  移除。设置卡片因此注册为独立 `settings.section`，且不带 `locale` 字段——
  带 `locale` 的条目会去解析 locale 命名空间，而我们的命名空间不是已注册
  的家族 locale，整卡会隐形。
- **服务端设置通道当前不可用**（`scope.set()` 恒 false），卡片偏好走
  `localStorage`（`dsh.modelPicker.*` ＋跨标签页事件），不走 `webUiSettings`。

## 配置

宿主侧暂无配置项——bundle 条目不带 `config` 段。用户偏好（隐藏模型、背景
色、按会话子代理路由）都在设置页卡片和选择器里管理。

## 模型事实

选择器读到的目录只有 id / name / description / reasoning，没有上下文窗口和
输入模态。宿主半边用宿主自己的 `llm` 服务（`listModels` +
`resolveModelInfo`）把它们发到 `/api/model-picker/models`，每行因此不用逐个
模型往返就能带上徽章。事实按「供应商/模型」记忆化，跨重建复用；某家供应商
在采集时还没就绪，载荷会标成不完整，浏览器半边据此再取一次，而不是让那家
供应商整页都没有徽章。

没有任何外部进程，也没有需要另装的 CLI：这些事实完全来自插件运行所在的宿主。

更早的版本还会在每次刷新时起两次 `dim` CLI，用来给行加价格、并列出「新发现
模型」。在本机实测：每次刷新 2 个子进程、1.3s 挂钟时间（约 1.8s CPU）、11.6MB JSON，其中 37ms 是
宿主事件循环上的同步 `JSON.parse`；换来的是一份没有任何界面渲染的价格字段，
以及一批供应商归属靠模糊匹配、会把模型路由到别家去的发现行。

## 测试与性能

- **`npm test`** — 两套纯 Node 测试：`scripts/host-route.mjs` 驱动真实路由
  处理器（事实缓存、子代理路由、错误守卫），`scripts/interaction.mjs` 在
  jsdom 里渲染选择器并驱动打开/搜索/收藏/强度/虚拟列表窗口/设置卡片，共 123
  项断言。宿主 peer 依赖缺失时自动 SKIP；不碰网络、不起子进程，结果确定，任何
  机器上都是绿的（实测：去掉 `dim` 桥后 CPU 从 19.6s 降到 0.9s）。
- **冷启动有界等待** — `/api/model-picker/models` 冷缓存时先等正在跑的采集
  最多 3 秒，重启后第一次打开通常在同一个请求里就拿到事实（实测首次载荷
  3.60s → 2.5–3.3s）；只有更慢的目录才退回快 503，由浏览器重试一次。暖缓存
  走 stale-while-revalidate。
- **列表虚拟化** — 弹窗只挂载视口附近的行（线上 310 行里 ~13 行），撑开
  两个占位 div 保持总高与滚动条不变；组头滚出窗口时由同式样的合成头钉在
  顶部。线上实测：开门 58.7 → 23.5ms（中位），DOM 节点 5506 → 1170；真实
  浏览器 bench：整轮交互累计渲染 243 → 65ms。行高由「有无描述行」确定
  （38/50px），不测 DOM，滚动数学零重排。细节见
  [CHANGELOG](CHANGELOG.md)。

