# 开发指南

简体中文 · [English](en/developing.md)

所有命令默认在仓库根目录运行。发布通过本地 `scripts/release.sh <version>` 构建 macOS 与固件发布包，再推送 `v<version>` Tag 并发布 GitHub Release（仓库未配 GitHub Actions CI）。工程约定见仓库规范 `AGENTS.md`（存在时优先遵循）。

## 环境要求

- Go：以 `go.mod` 的 `go` 指令为准
- 前端：Node.js 22+ 与 pnpm（以 `frontend/package.json` 的 `packageManager` 为准）
- 固件：PlatformIO Core（平台与依赖固定在 `firmware/platformio.ini`）

## 本地启动

```sh
pnpm -C frontend install --frozen-lockfile
scripts/build-web.sh
go run . --dev
```

`scripts/build-web.sh` 会构建 React（Web）与 Svelte（Desktop），并同步网页产物至 `internal/server/webapp/build` 供 Go 内嵌。

- **原生桌面热更新**（勿同时启动 `dev:desktop`）：

```sh
go tool mygo dev
```

- **仅调试网页与接口**（使用独立测试库，先退出占用 `18680` 的进程）：

```sh
go run ./cmd/todayd serve --db /tmp/today-dev.db --addr 127.0.0.1:18680 --dev
pnpm -C frontend dev:web
```

修改 Go 绑定方法后运行 `go tool mygo generate` 更新 `frontend/desktop/src/mygo.ts`，不要手改生成文件。

## 目录职责

| 路径 | 职责 |
| --- | --- |
| `internal/store` | SQLite 数据表、重复规则、多用户、习惯、纪念日与操作去重 |
| `internal/server` | 业务服务、会话与设备鉴权、API v2、帧响应与 Web Push |
| `internal/frame` | TBF 二进制格式、排序、7 套主题版式与 1-bit 渲染 |
| `internal/host` | MyGo 菜单栏、窗口绑定、本地/远程双模式与更新 |
| `internal/backup` | 自动备份、保留策略与恢复 |
| `internal/app` | 共享配置、版本信息与滚动诊断日志 |
| `frontend/web` | React 网页工作台与 PWA |
| `frontend/desktop` | Svelte 菜单栏下拉面板、引导页与设置窗口 |
| `frontend/shared` | 共用类型、Slate/Graphite 令牌、波纹动画与品牌几何 |
| `firmware/src` | ESP32-S3 取帧、配网、配对、显示、按键与 OTA |

## 常用校验命令

```sh
go test ./...
pnpm -C frontend/shared check
pnpm -C frontend/web check && pnpm -C frontend/web lint && pnpm -C frontend/web test
pnpm -C frontend/desktop check && pnpm -C frontend/desktop test
```
