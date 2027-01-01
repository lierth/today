# Docker 部署 Today

简体中文 · [English](en/docker.md)

Today 服务端 `todayd serve` 使用多阶段镜像构建，以非 root 用户（`today:10001`）运行，内置 `tzdata`、`ca-certificates` 与 `/healthz` 健康检查。

## 快速启动

```sh
export TODAY_ADMIN_USER="admin"                 # 可选，默认 admin
export TODAY_PASSWORD="your-strong-password"    # 至少 8 位，仅首次建库生效，不写入日志
export TODAY_ORIGIN="https://today.example.com" # 可选，启用 Web Push 与反向代理 CSRF 校验

docker compose up -d --build
```

未设置 `TODAY_PASSWORD` 时，首次启动会在容器日志打印一次随机密码：

```sh
docker compose logs today
docker compose ps
curl http://127.0.0.1:18680/healthz
```

## 环境变量

优先级：**命令行参数 > 环境变量 > `/data/config.json` > 默认值**。

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `TODAY_ADDR` | `0.0.0.0:18680` | 监听地址与端口 |
| `TODAY_DB` | `/data/today.db` | SQLite 数据库路径 |
| `TODAY_DATA_DIR` | `/data` | 数据根目录（配置、备份、日志、固件） |
| `TODAY_ADMIN_USER` | `admin` | 首次建库创建的管理员用户名 |
| `TODAY_PASSWORD` | 空 | 初始登录密码（至少 8 位；库已有用户时忽略） |
| `TODAY_TZ` | `Asia/Shanghai` | 默认时区（仅未写入 `timezone` 时初始化） |
| `TODAY_ORIGIN` | 空 | 对外访问的 HTTPS Origin（Web Push VAPID、邀请链接、CSRF 校验） |
| `TODAY_WEB_DIST` | `/srv/web` | 前端静态产物目录 |
| `TODAY_LOG_KEEP_DAYS` | `7` | 诊断日志保留天数（有效范围 `1–90`；单文件上限 `10MB`，总上限 `50MB` 自动清理） |

## HTTPS 反向代理

安装 PWA、注册 Service Worker 与订阅 Web Push 均需要 HTTPS（或 `localhost`）。建议在容器前使用 Caddy 或 Nginx 终结 TLS，并设置匹配的 `TODAY_ORIGIN`。

## 备份与升级

持久化数据全部位于挂载卷 `/data`（`today.db`、`backups/`、`config.json`、`firmware/`、`logs/`）：

```sh
# 备份
cp -a ./data ./data-backup-$(date +%Y%m%d)

# 升级（本地构建）
git pull && docker compose up -d --build

# 升级（远程镜像）
docker compose pull && docker compose up -d
```
