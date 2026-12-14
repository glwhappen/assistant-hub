# 沙箱方案验证记录（2026-12-04）

## 结论

bwrap 沙箱可用：助手进程完全关在自己的目录里，读写和命令都只影响沙箱内。

## 实测

| 项 | 结果 |
|---|---|
| 沙箱内跑 pi | ✅ 0.84.2 |
| 沙箱内调模型 | ✅ 5.0–6.6 秒一轮 |
| 沙箱内 `ls /` | 只有 `bin dev etc lib lib64 proc run tmp usr work` |
| 沙箱内 `ls -la /root` | 只有我们自己 bind 进去的 `.pi`，无任何真实文件 |
| 读 `/me` | ❌ No such file or directory |
| 写 `/root/leak.txt` | ❌ 被拒（文件不存在） |
| 启动开销 | ~3.1 秒（比主机还快，因为不加载那些扩展） |

## 三个坑

1. **`/etc/resolv.conf` 是指向 `/run` 的软链**。只挂 `/etc` 时沙箱内没有 DNS，模型调不通（报 Connection error）。必须同时 `--ro-bind /run /run`。
2. **沙箱的 agent dir 里不能放 `settings.json`**。里面的 `packages` 列表会触发 npm install，启动卡 90 秒以上。
3. **模型定义在 `models-store.json`（不是 `models.json`）**。漏了会报 `model not found for provider`。

## 实现

`server/sandbox.mjs`：

- `SandboxSession`：spawn `bwrap + pi --mode rpc`，事件按 **`\n` 手动分帧**（pi 文档明确说不能用 Node readline，它会按 U+2028/2029 切，破坏 JSON）。
- `ensureSandboxAgentDir`：给沙箱准备独立的 `.pi/`，只放指定 provider 的凭据 + 模型定义。
- `createSandboxPool`：按 slug 复用进程，10 分钟空闲回收。

## 还没做

- 接进 BFF 的聊天路由（助手配置加 `sandbox: true` 后走沙箱）
- 给沙箱配独立的历史读取（会话文件是 pi 原生格式，在沙箱的 `.pi/sessions/`）
- 网络收紧：现在是保留网络（模型要联网），可选 `SANDBOX_NO_NET=1` 断网但要额外做模型出口代理
