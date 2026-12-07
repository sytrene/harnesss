# Agent Note: 网页应用授权保留在网站会话内

Status: implemented

[English](2026-12-07-web-apps-authorization-session.md) | 中文

## 问题

网页工作区曾在系统浏览器中打开 Google 授权，因为 Google 会拒绝内嵌用户代理。WebContentsView 让每个网站使用独立的持久分区，而系统浏览器没有该分区 Cookie 的副本。Clerk 会把 OAuth 请求绑定到一个客户端，回调依靠 `__client` Cookie 识别该客户端。缺少该 Cookie 时，回调返回 `authorization_invalid`，前端 API 返回“Unauthorized request”。在系统浏览器完成流程后，内嵌网站也仍处于未登录状态。

## 决策

授权保留在网站的浏览上下文内。Google 导航在网站视图中执行，网站弹窗作为继承该网站分区和 opener 的沙箱应用窗口打开。回调到达发起授权时的同一 Clerk 客户端和 Cookie，由网站自身的回调完成登录。工作区不再显示登录环境相互独立的提示。

## 考虑过的替代方案

**导入系统浏览器 Cookie。** 需要按浏览器解密 profile，而且 Chromium 可能持有 profile 锁。

**使用本机回环回调并交换 ticket。** 网站必须配置自定义重定向地址，而本修复适配其现有 Clerk 配置。

**只修改用户代理。** Chrome 用户代理能让 Google 接受流程，但无法恢复缺失的 Clerk 客户端。

## 影响

同标签授权期间视图会离开网站，并通过网站回调返回；取消操作停在身份提供方页面。Google 收到 Electron 的 Chromium 用户代理并继续接受。弹窗保留网站分区、opener 和现有的八窗口上限。工具栏的系统浏览器打开操作仍是独立环境，不共享 Cookie。

## 验证

单元测试覆盖允许的 Google 弹窗共享网站会话、允许的主 frame 授权导航，以及保留的非 Google 弹窗路径。通过已安装应用完成一次真实 Clerk 登录仍是发布检查。
