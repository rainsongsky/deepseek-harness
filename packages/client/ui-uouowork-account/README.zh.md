---
description: "展示 uouo.work 账号、租户和 Desktop 模式控制。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-uouowork-account

[English](README.md) | 中文

## 概述

为 Agent 工作区提供统一的 uouo.work 账号入口、租户选择、个人头像、Uouo Work 账号页面和共享显示偏好。Host 会在重启后从本地凭据提供方恢复仍有效的授权；授权过期、撤销或退出登录后需要再次授权。

## 目录

- [使用此包](#use-this-package)
- [模型体验](#model-experience)
- [已知限制与待办](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用此包

此客户端插件与 Uouo Work 账号 Host 服务、侧栏和 Conversation 外壳一同加载。插件注入 `remote.uouoworkAccount` 以执行账号操作，并注入 `remote.session` 以在登录后初始化默认模型。当 `uouoworkAccount/watch` 权限可用时，插件在应用顶栏注册租户选择器和账号菜单。租户菜单会显示有效成员关系的 slug 和当前用户角色，按 Uouo Work 的四种头像颜色循环显示；只有所有者会看到“管理后台”，打开前会切换到对应租户，再导航到 `/organization-admin/overview`。Agent 租户菜单还提供“创建企业”和“加入企业”，点击后会打开办公模式，用户可在那里完成操作。办公与 Agent 租户菜单的宽度和高度上限保持一致。账号菜单展示已登录用户的姓名、邮箱和由 Host 确认的账号会话状态。它会分别显示账号加载中、未登录、等待授权、已连接、状态未知或授权失败，不会显示平台在线状态。账号加载或操作错误显示在账号菜单内，不会改变顶栏高度。头像通过经过认证的 Uouo Work Harness API 显示当前 Matrix 资料头像；未设置头像或服务暂不可用时显示账号首字母。鼠标悬停或键盘聚焦头像时才显示相机标记；点击头像会打开图片选择器。Client 会把 PNG、JPEG 或 WebP 图片编码为受大小限制的居中方形并发送给 Host；Host 会更新 Uouo Work 和 Harness 共用的 Matrix 资料头像。删除头像时也会清除这份共享资料。本机旧头像覆盖会被忽略并清除，避免遮挡共享头像。空白会话首页和展开态侧栏共用 uouo.work 图标与字标。选择租户会更新 Host 为新建 Harness Session 使用的默认租户。Agent 任务历史仍由 Harness Session 管理；此包不会读取或修改 Uouo Work 的 Agent 历史任务。

在未登录账号菜单中选择“登录”后，客户端会立即请求 Host 创建 PKCE 授权请求。授权进行中时，菜单会打开现有进度对话框，不会重复创建登录请求。浏览器客户端会在新标签页打开授权 URL，并立即移除 opener 访问；Desktop 则委托给隔离的 Uouo Work 授权视图。登录对话框保留进度、取消和手动重新打开授权页的入口。仅有 Uouo Work 网页登录态不会让 Harness 登录；用户还需要完成授权，再由 Host 交换返回的 code。Host 会将 Platform 授权保存在凭据提供方中，并在启动时恢复，直到授权过期或被撤销；退出登录会删除授权。客户端不会收到 bearer token 或 PKCE verifier。

普通 Web 登录时由 uouo.work 授权页处理企业选择。Agent 启动地址包含 `tenant_id` 时，客户端会等待 Host 刷新成员关系，确认该租户仍有效后再切换。Web 客户端会在工作区上方显示阻断式登录对话框，直到 Host 账号状态确认 Uouo Work 已登录。退出登录或账号状态失效后，工作区会再次被遮挡。登录失败时，对话框会显示 Host 提供的安全错误说明或稳定错误码。现有 DSH 启动令牌和 Cookie 仍是 Web Host 的首层访问校验；Uouo 登录对话框在已通过校验的应用加载后显示。

存在 Desktop bridge 时，退出登录会使用 bridge，由它处理 Host 退出登录和隔离的浏览器分区清理。Web 客户端调用 `uouoworkAccount` Remote 的退出方法，并保留浏览器中的 Uouo Work 登录会话。办公模式操作在 Desktop 中打开隔离窗口，在 Web 中导航当前浏览器标签页到 Uouo Work。

英文和中文文案由 `uouowork.account` locale 命名空间维护。

触屏设备和窄顶栏下，模式选项只显示图标，让顶栏保持单行；移动端继续显示租户名称、`uouo.work` 品牌副标题和租户菜单箭头。

应用顶栏左侧显示租户选择器和“办公模式 / Agent模式”切换，右侧显示搜索、新会话和圆形账号入口。模式切换中，办公模式使用公文包图标，Agent模式使用闪光图标。账号入口会打开右侧账号卡片，并模糊页面背景。卡片显示已登录身份和由 Host 确认的账号会话状态；未包含服务器名的用户名会按 `@用户名:uouo.work` 显示；语言与主题行会在相邻位置打开浮层，选项更新应用共用的 locale 和 theme 服务。“消息”打开 `/messages`，“设置”打开 `/settings/profile`，“我的个人名片”打开资料设置页，“管理后台”打开 `/organization-admin/overview`，均使用当前账号的 Uouo Work origin。原产品的个人名片入口是无独立路由的弹窗，因此 Harness 使用资料设置页。帮助入口显示原产品的提示，建议联系当前企业管理员。浏览器客户端在新标签页打开这些页面；Desktop 使用隔离的 Uouo Work 办公窗口。Web 版中，Uouo Work 的 Agent 入口会在当前浏览器标签页打开带有当前租户的配置地址。Harness 会通过已登录的 Uouo Work 账号校验该租户后再切换。此交接不携带 Host 登录令牌，Host 原有登录校验仍然生效。语言和主题会立即应用到本地，并将受支持的值同步到 Uouo Work 账号偏好：中文和英文，以及跟随系统、浅色和深色主题。其他本机语言或主题仍只在本地生效。登录后及打开菜单时会读取 Uouo Work 保存的偏好；同步失败时保留本地选择并在菜单中提示。选择租户会改变新建 Harness Session 捕获的默认租户。

<a id="model-experience"></a>
## 模型体验

间接地，租户选择会让新 Session 获得 Host 模型服务使用的 Uouo 租户绑定。

#### KV 缓存影响

租户选择不会增加提示前缀或缓存专用字段。

## 已知限制与待办

<a id="known-limitations-and-deferred-work"></a>

- 浏览器客户端退出登录不结束浏览器中的 Uouo Work 登录会话。

-----

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文 — 点击展开</summary>

无。

</details>
