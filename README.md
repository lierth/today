<div align="center">

<img src="resources/icon.svg" alt="Today" width="80" height="80" />

<h1>Today</h1>

<p><strong>把今天的事留在眼前，不用反复掏手机。</strong></p>

<p>轻量化自托管个人日程系统：Mac 菜单栏 1 秒记录 · 网页与 PWA 随时同步提醒 · 4.2 寸反射墨水屏全天候安静陪伴。</p>

<p align="center">
  <a href="https://github.com/lierth/today"><img src="https://img.shields.io/badge/version-v1.0.0-1f1d1a?style=flat-square" alt="Version v1.0.0" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-2ea043?style=flat-square" alt="MIT License" /></a>
  <a href="go.mod"><img src="https://img.shields.io/badge/Go-SQLite-00ADD8?style=flat-square&logo=go&logoColor=white" alt="Go and SQLite" /></a>
  <a href="docs/docker.md"><img src="https://img.shields.io/badge/Docker-Self--Hosted-2496ED?style=flat-square&logo=docker&logoColor=white" alt="Docker" /></a>
  <a href="#mac-应用从源码构建"><img src="https://img.shields.io/badge/macOS-Menu%20Bar-111111?style=flat-square&logo=apple&logoColor=white" alt="macOS Menu Bar" /></a>
  <a href="docs/flashing.md"><img src="https://img.shields.io/badge/ESP32--S3-4.2%22%20RLCD-E2532F?style=flat-square&logo=espressif&logoColor=white" alt="ESP32-S3" /></a>
</p>

<p align="center">简体中文 · <a href="README.en.md">English</a></p>

<br />

<img src="docs/screenshots/desktop-today-dark.png" alt="Today Desktop (Graphite Dark)" width="100%" />

</div>

---

## 界面预览

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/screenshots/desktop-today-light.png" alt="Slate 浅色主题" width="100%" /><br />
      <sub>Slate 浅色主题</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/screenshots/desktop-timeline-dark.png" alt="全局弹性时间轴" width="100%" /><br />
      <sub>全局弹性时间轴</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/screenshots/desktop-subscriptions-dark.png" alt="订阅管理与实时汇率" width="100%" /><br />
      <sub>订阅管理与实时汇率</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/screenshots/desktop-stats-dark.png" alt="任务复盘与统计图表" width="100%" /><br />
      <sub>任务复盘与统计图表</sub>
    </td>
  </tr>
</table>

<table>
  <tr>
    <td align="center" width="33%">
      <img src="docs/screenshots/mobile-today-dark.png" alt="手机 PWA 今天" width="240" /><br />
      <sub>手机 PWA · 今天</sub>
    </td>
    <td align="center" width="33%">
      <img src="docs/screenshots/mobile-matrix-dark.png" alt="手机 PWA 四象限" width="240" /><br />
      <sub>手机 PWA · 四象限</sub>
    </td>
    <td align="center" width="33%">
      <img src="docs/screenshots/mobile-habits-dark.png" alt="手机 PWA 习惯打卡" width="240" /><br />
      <sub>手机 PWA · 习惯打卡</sub>
    </td>
  </tr>
</table>

## 核心特性

| 端 | 能力 |
| --- | --- |
| **网页工作台 & PWA** | 今天 / 收集箱 / 即将到来 / 日历（节气、法定节假日调休）/ 四象限 / 习惯打卡与时长计时 / 倒数纪念日与 3 年连续事件轴 / 统计与历史；自然语言录入、专注倒计时悬浮胶囊、快捷指令 / Siri 零 AI 速记、移动端滑动操作与角标同步、Slate / Graphite 双主题（水波纹切换）、全端中英双语（`中 / EN`）、离线秒开、全机型 36 张 iOS 启动图与 Web Push |
| **Mac 菜单栏应用** | Retina 旭日图标 + 进度环 / 智能下一项 / 实时计时提示；376px 紧凑下拉面板（实时计时条、习惯胶囊、倒数日与提醒铃铛）、内嵌融合标题栏工作台窗口、macOS 原生通知桥接、精简 4 页原生设置与远程秒级同步；支持**本地托管**与**远程后端**双模式 |
| **自托管服务端** | Go + SQLite 单二进制 / Docker 镜像，非 root 运行；多用户账号、邀请码注册与权限隔离；单请求 `/api/v2/bootstrap` 首屏水合 + `ETag 304` + 内存预压缩缓存；法定节假日每日自动同步；自动滚动备份、管理员网页一键恢复与诊断日志 |
| **ESP32-S3 4.2" 反射墨水屏** | 400×300 1-bit 低功耗常亮；7 套主题（`desk-split` / `swiss-clock` / `bento-ink` / `timeline` / `life-board` / `zen-paper` / `dense-list`）；专注态焦点显示、温润木琴/风铃物理合成提示音（防爆音与对数音量曲线）、离线勾选回传、热点配网、配对码与 OTA 固件升级 |

## 快速开始

### Docker Compose（推荐）

```sh
export TODAY_ADMIN_USER="admin"                # 可选，默认 admin
export TODAY_PASSWORD="your-strong-password"   # 至少 8 位，仅首次建库生效
export TODAY_ORIGIN="https://today.example.com" # 可选，启用 Web Push 与反向代理校验

docker compose up -d --build
```

未设置 `TODAY_PASSWORD` 时，首次启动会在日志中打印一次随机密码（`docker compose logs today`）。访问 `http://127.0.0.1:18680`。完整参数与 HTTPS 反代见 [docs/docker.md](docs/docker.md)。

### Mac 应用（从源码构建）

需要 Go（以 `go.mod` 为准）、Node.js 22+ 与 pnpm（以 `frontend/package.json` 为准）：

```sh
pnpm -C frontend install --frozen-lockfile
scripts/build-web.sh
go run . --dev
```

### 接入 ESP32-S3 墨水屏

适用微雪 **ESP32-S3-RLCD-4.2**。刷机完成后长按 `KEY` 3 秒打开配网热点，配置 2.4 GHz Wi-Fi，在网页「设置 → 设备」或 Mac 设置中完成配对。详见 [docs/flashing.md](docs/flashing.md)。

## 文档导航

| 文档 | 内容 |
| --- | --- |
| [docs/docker.md](docs/docker.md) | Docker 部署、环境变量、HTTPS 反代与备份升级 |
| [docs/usage.md](docs/usage.md) | 多用户登录、自然语言与快捷键、习惯/纪念日、备份策略 |
| [docs/flashing.md](docs/flashing.md) | 墨水屏按键、源码刷机、配网配对与 OTA |
| [docs/developing.md](docs/developing.md) | 本地开发、目录职责、MyGo 绑定生成与校验命令 |
| [DESIGN.md](DESIGN.md) | 视觉令牌、UI 原语、API v2 核心契约与 PWA 规范 |
| [CHANGELOG.md](CHANGELOG.md) | 版本变更记录 |

## 开源协议

本项目基于 [MIT License](LICENSE) 开源。第三方依赖许可声明见 [resources/THIRD_PARTY_NOTICES.txt](resources/THIRD_PARTY_NOTICES.txt)。
