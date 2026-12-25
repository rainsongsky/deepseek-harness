---
kind: upgrade-guide
description: "Remote 浏览器 Cookie 改用新的签名密钥并携带已验证账号身份，因此已有浏览器登录会失效，必须重新签发。"
---

# 浏览器账号需要重新登录

[English](guide.md) | 中文

## 变更

Remote 浏览器 Cookie 现在携带 Host 验证过的 principal，因此每位 Uouo Work 用户拥有单独的账号、租户、Workspace 和 Session 访问范围。Host 首次加载新格式时会轮换旧版 Remote 签名密钥记录。旧密钥签发的 Cookie，包括 owner 的二维码或配对登录，轮换后都不能再通过认证。

用户 Workspace 存储在由已验证的 Uouo Work origin、用户 ID 和所选租户共同确定的目录下。没有租户所有权的旧 Workspace 记录会保留在磁盘上，但不会向租户用户显示；系统不会从旧路径推断租户。请在当前租户的 Workspace 根目录内创建或选择目录。

面向租户的 Remote 插件调用现在必须满足由签名用户和当前租户派生的范围。设置、凭据、语音选择与准备任务取消、Schedule、Session 和 Workspace 均按此范围访问；调用中指定 Session 或 Workspace 时，还必须具有该资源的授权。Host 级插件安装和更新、任意 Host 文件访问、目录选择器、终端控制、全局命令执行和部署级默认模型初始化仍只允许 owner。

## 迁移

1. 升级后重新加载浏览器页面。如果页面返回登录入口，请重新登录 Uouo Work。仅使用 owner 身份的浏览器需要重新申请二维码或配对登录。
2. 确认页面已打开并显示预期的 Uouo Work 账号。每个浏览器都要单独完成登录；已有 Host owner 登录不会自动选择某个 Uouo Work 用户账号。
3. 使用账号设置、凭据、语音偏好或准备任务取消、Schedule、Session 或 Workspace 前，请先选择目标租户。Host 级插件管理和本机控制需要 Host owner。
