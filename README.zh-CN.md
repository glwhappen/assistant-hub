# assistant-hub

> **工作名。** 一个给 [pi](https://github.com/earendil-works/pi) 的轻量聊天壳子——微信/飞书的观感、ChatGPT 的内容排版、pi 的执行能力。

[English](./README.md) · 简体中文

---

<p align="center">
  <img src="./docs/screenshots/desktop-light.png" alt="Desktop, light theme" width="820">
</p>
<p align="center">
  <img src="./docs/screenshots/desktop-dark.png" alt="Desktop, dark theme" width="400">
  <img src="./docs/screenshots/mobile.png" alt="Mobile" width="170">
</p>

## 为什么做这个

pi 是个很好的 agent 运行时，但它的网页界面是为*工程活*设计的：会话按目录分组、工具输出是原始文本、面板很密。调试的时候很顺手，聊天的时候很累。

assistant-hub 是另一半：以聊天为中心的壳子。

- **每个小助手就是一个文件**——名字、头像、人设、模型、工具白名单。复制这个文件，就等于复制了这个助手。
- **可以只跟一个聊，也可以拉一间房让几个助手互相讨论**，直到得出结论（有硬性预算，不会无限烧 token）。
- **助手可以分享**——导出一个 Markdown 文件给朋友，他导入自己的部署就能用。

它**不打算**做成聊天平台：没有通讯录、没有好友申请、没有语音通话。只有会话、助手、房间——跑在你自己掌控的后端上。

## 当前状态

**早期版本。** 已支持单聊、群聊、助手分享及基础多用户访问。

| 阶段 | 范围 | 状态 |
|---|---|---|
| P0 | 壳子：响应式布局、亮/暗主题、多语言 | ✅ 完成 |
| P1 | BFF：登录、会话、流式、工具卡片 | ✅ 完成 |
| P2 | 助手定义、按助手会话、话题层 | ✅ 完成 |
| P3 | 助手只读分享页、从 Markdown 克隆 | ✅ 完成 |
| P4 | 房间：多个助手同处一个会话 | ✅ 完成 |
| — | 沙箱执行（bwrap），给需要工具的助手 | ✅ 完成 |
| — | 按助手的日/月成本额度 | ✅ 完成 |
| — | 多用户：账号、归属、共享助手权限 | ✅ 基础功能已实现 |

### 安全模型 —— 对外暴露前先读这段

- **管理员密码不得共享。** 仅使用密码即可进入管理员账户。普通用户使用独立账号，会话与共享助手权限受限。
- **沙箱只隔离文件系统，不隔离秘密。** 有 `bash` 的沙箱助手能读到自己的模型凭据，除非凭据代理在跑——原因和当前缓解措施见 [SPEC 第十四节](./SPEC.md)。
- **额度按助手计算、在每轮开始前判断**，依据是已记账的金额，所以一条被放行的消息仍可能让总额超过上限。
- **凭据绝不进仓库。** `npm run secret` 会检查几种常见的泄漏途径。

> 安全模型与漏洞报告流程见 [SECURITY.md](./SECURITY.md)。

> 生产部署（systemd、沙箱、发布闸门）见 [docs/deploy.md](./docs/deploy.md)。

## 快速开始

```bash
# 只跑前端
git clone https://github.com/glwhappen/assistant-hub.git
cd assistant-hub/web
npm install
npm run dev
```

需要 Node.js 22+（见 `.nvmrc`）。

要跑完整栈（BFF + 沙箱 + 房间），再起后端：

```bash
cd ../server && npm install
HUB_PASSWORD_FILE=../.hub-password node index.mjs
```

后端需要一个可达的 pi-web 实例（`PI_WEB_URL`，默认指向本机地址）；沙箱助手还需要 `bwrap` 以及沙箱镜像路径里的 Node/pi 二进制。

## 设计上刻意的三件事

1. **助手消息不用气泡。** 回复里有代码块、表格、工具卡片，套气泡会挤成一团。只有*你自己*的消息是气泡，微信那种。
2. **工具调用是折叠卡片**（“查了食材库 · 3 项匹配 · 1.2s”），绝不倒原始 JSON。
3. **亮色是默认。** 暗色是切换项，不是身份。

设计 token、断点、组件规则见 [docs/design.md](./docs/design.md)。

## 助手格式

```yaml
name: 菜谱参谋
slug: cook
avatar: 🍳
tagline: 做饭这件事我只讲两件事：好吃、省事。
model: glm-4.6
thinking: medium
tools: [read, write]
cwd: ./workspaces/cook
---
你是个务实的家常菜厨师。永远不要推荐需要洗两个锅以上的菜。
```

`---` 之后是正文，也就是人设本身。详见 [docs/assistants.md](./docs/assistants.md)。

## 参与开发

欢迎提 Issue 和 PR。动手前先读 [CONTRIBUTING.md](./CONTRIBUTING.md)——提交信息用约定式提交，界面改动必须保持亮色为默认。

如果你用 AI 编程助手参与这个仓库，让它先读 [AGENTS.md](./AGENTS.md)。

## 许可证

[MIT](./LICENSE)
