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

此客户端插件与 Uouo Work 账号 Host 服务、侧栏、Conversation 外壳和 Workspace 导航一同加载。插件注入 `remote.uouoworkAccount` 以执行账号操作，注入 `remote.session` 和 `remote.models` 以在登录后初始化默认模型，注入 `sessions` 以在租户变更时替换 Harness 历史列表，并注入 `uiWorkspace` 以在新租户无法查看主视图 Session 时清除旧任务详情。当 `uouoworkAccount/watch` 权限可用时，插件在应用顶栏注册租户选择器和账号菜单。租户菜单会显示有效成员关系的 slug 和当前用户角色，按 Uouo Work 的四种头像颜色循环显示；只有所有者会看到“管理后台”，打开前会切换到对应租户，再导航到 `/organization-admin/overview`。Agent 租户菜单还提供“创建企业”和“加入企业”，点击后会打开办公模式，用户可在那里完成操作。办公与 Agent 租户菜单的宽度和高度上限保持一致。账号菜单展示已登录用户的姓名、邮箱和由 Host 确认的账号会话状态。它会分别显示账号加载中、未登录、等待授权、已连接、状态未知或授权失败，不会显示平台在线状态。账号加载或操作错误显示在账号菜单内，不会改变顶栏高度。头像通过经过认证的 Uouo Work Harness API 显示当前 Matrix 资料头像；未设置头像或服务暂不可用时显示账号首字母。鼠标悬停或键盘聚焦头像时才显示相机标记；点击头像会打开图片选择器。Client 会把 PNG、JPEG 或 WebP 图片编码为受大小限制的居中方形并发送给 Host；Host 会更新 Uouo Work 和 Harness 共用的 Matrix 资料头像。删除头像时也会清除这份共享资料。本机旧头像覆盖会被忽略并清除，避免遮挡共享头像。空白会话首页与展开态侧栏均显示 uouo.work Agent 字标，并使用与 Agent 模式相同的闪光图标。切换租户时会重新读取模型目录、根据当前租户可用模型校准 Host 默认选择，并将 Harness Session 历史列表替换为该租户绑定的任务。主视图 Session 不在新租户刷新后的目录中时，导航会打开该租户的空白 Session。尚无对话事件的顶层 Session 会跟随所选租户；已有对话事件的 Session 保持原租户绑定。Agent 任务历史仍由 Harness Session 管理；此包不会读取或修改 Uouo Work 的 Agent 历史任务。

Agent Client 确认登录或切换租户后，会调用 `ctx.uiWorkspace.initializeDefaultWorkspace()`，为当前 Uouo 账号和租户创建或复用各自的默认工作区；此调用不会创建 Session。初始化失败时会显示 Workspace 通知。

侧栏底部的设备图标会打开当前账号和租户的 Host 设置。侧栏展开时，图标与设置同一行并靠最右侧对齐；窄栏中则放在设置上方，保留足够的点按面积。Host 类型只有云端和桌面端；Web 与 Desktop 是客户端平台。每个客户端默认使用当前 Host，不需要先登记，并分别记住自己选择的关联 Host。明确选择本地 Agent 后会一直使用本机，直到用户在此 Desktop 中切换到其他已登记 Host。切回“当前设备”会清除当前客户端的选择。导航到已关联 Host 后会读取该 Host 自己的 Workspace 和 Session 历史。用户可以修改已关联 Host 的显示名称，地址保持不变。添加 Host 会创建一个五分钟有效、仅能由同一账号和租户消费一次的认证挑战，并在单独的浏览器页面打开候选 Host 的验证页；候选 Host 会要求用户填写 Uouo Work 账号和密码，只有相同账号和租户完成重新验证后才会登记到设备连接列表。Desktop 保留在设备列表页，用户需要主动选择“切换”。Web 客户端可以切换到可访问的桌面端 Host，使用它的 Workspace、任务历史并在该桌面端执行电脑操作。Loopback 地址只能由运行该 Host 的 Desktop 使用；远程客户端需要可访问的地址。

在未登录账号菜单中选择“登录”后，客户端会立即请求 Host 创建 PKCE 授权请求。授权进行中时，菜单会打开现有进度对话框，不会重复创建登录请求。浏览器客户端会在新标签页打开 Uouo Work `/login` 页面，立即移除 opener 访问，并用 `return_to` 携带 Host 创建的授权 URL；开发服务 `https://dev.uouo.work` 对应登录页 `https://dev.uouo.work:5174/login`。登录页会返回原 Host 授权请求，完成回调后恢复请求登录的 Host。Desktop 会在隔离的 Uouo Work 授权视图中打开同一登录页。登录对话框保留进度、取消和手动重新打开授权页的入口。仅有 Uouo Work 网页登录态不会让 Harness 登录；用户还需要完成授权，再由 Host 交换返回的 code。Host 会将 Platform 授权保存在凭据提供方中，并在启动时恢复，直到授权过期或被撤销；退出登录会删除授权。客户端不会收到 bearer token 或 PKCE verifier。

普通 Web 登录时由 uouo.work 授权页处理企业选择。Agent 启动地址包含 `tenant_id` 时，Host 会在交接期间核实并保存该租户；返回的页面地址会移除此一次性选择参数，刷新后恢复已保存租户。客户端切换租户成功后，也会清除当前地址中的旧启动租户，避免刷新时重新选择旧租户。初次检查账号时，Web 会用中性转圈提示并暂时阻断工作区；Host 确认账号未登录后才显示登录对话框。退出登录或账号状态失效后，工作区会再次被阻断。登录失败时，对话框会显示 Host 提供的安全错误说明或稳定错误码。现有 DSH 启动令牌和 Cookie 仍是 Web Host 的首层访问校验；Uouo 登录对话框在已通过校验的应用加载后显示。

Web 退出登录会先缓存当前账号邮箱，通过 account Remote API 撤销 Harness grant，然后导航到 Uouo Work `/login?dsh_logout=1&email=...`；跳转期间 Web 登录门禁保持关闭。Uouo Work 会在挂载页面前消费该信号，使用自己保存的 Matrix token 调用 `/_matrix/client/v3/logout`，并清除本地 Matrix 与 Platform 会话状态；登录页会用邮箱参数预填之前的账号。Matrix 凭据始终留在 Uouo Work 来源下，不依赖跨端口 Cookie。Desktop 会尝试注销隔离的 Uouo Work 分区中的浏览器会话，随后退出 Host 账号并清理该分区，再在主窗口的隔离视图中显示 `/login?dsh_client=1&email=...`。从 Desktop 的关联 Host 页面退出时，客户端通过仅向已登记 Host 来源开放的主框架操作请求 Desktop 登出，因此仍走同一清理流程，登录页留在 Desktop 内。浏览器注销请求失败或被拒绝时会记录日志，但不会阻断本地退出。登录页无法加载时，Desktop 会显示本地化的网络错误提示，并保持账号退出状态。办公模式操作在 Desktop 中打开隔离窗口，在 Web 中导航当前浏览器标签页到 Uouo Work。

英文和中文文案由 `uouowork.account` locale 命名空间维护。

触屏设备和窄顶栏下，模式选项只显示图标，让顶栏保持单行；移动端继续显示租户名称、`uouo.work` 品牌副标题和租户菜单箭头。

应用顶栏左侧显示租户选择器和“办公模式 / Agent模式”切换，右侧显示搜索、新会话和圆形账号入口。模式切换中，办公模式使用公文包图标，Agent模式使用闪光图标。账号入口会打开右侧账号卡片，并模糊页面背景。卡片显示已登录身份和由 Host 确认的账号会话状态；未包含服务器名的用户名会按 `@用户名:uouo.work` 显示；语言与主题行会在相邻位置打开浮层，选项更新应用共用的 locale 和 theme 服务。“消息”打开 `/messages`，“设置”打开 `/settings/profile`，“我的个人名片”打开资料设置页，“管理后台”打开 `/organization-admin/overview`，均使用当前账号的 Uouo Work origin。原产品的个人名片入口是无独立路由的弹窗，因此 Harness 使用资料设置页。帮助入口显示原产品的提示，建议联系当前企业管理员。浏览器客户端在新标签页打开这些页面；Desktop 会在当前主窗口中打开隔离的 Uouo Work 办公视图，关联 Host Agent 也会在此窗口切换。Desktop 顶栏搜索会在该已登录窗口中打开搜索弹窗；Web 则在当前浏览器会话中显示内嵌 Spotlight 页面。Web 版中，Uouo Work 的 Agent 入口会在当前浏览器标签页打开带有当前租户的配置地址。Harness 会通过已登录的 Uouo Work 账号校验该租户后再切换。此交接不携带 Host 登录令牌，Host 原有登录校验仍然生效。语言和主题会立即应用到本地，并将受支持的值同步到 Uouo Work 账号偏好：中文和英文，以及跟随系统、浅色和深色主题。其他本机语言或主题仍只在本地生效。登录后及打开菜单时会读取 Uouo Work 保存的偏好；同步失败时保留本地选择并在菜单中提示。选择租户会改变新建 Harness Session 捕获的默认租户。

<a id="model-experience"></a>
## 模型体验

通过租户选择间接影响模型请求：Host 会重新读取模型目录，并根据当前租户可用模型校准默认选择；尚无对话事件的顶层 Session 跟随当前租户，已有对话事件的 Session 保持原租户绑定。

#### KV 缓存影响

租户选择不会增加提示前缀或缓存专用字段。

## 已知限制与待办

<a id="known-limitations-and-deferred-work"></a>

- Web 退出登录需要 Harness grant 撤销后仍能访问配置的 Uouo Work origin，以便由 Uouo Work 页面清理 Matrix 和 Platform 浏览器会话。

-----

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文 — 点击展开</summary>

无。

</details>
