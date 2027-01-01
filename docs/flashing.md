# 刷机指南

简体中文 · [English](en/flashing.md)

适用硬件：微雪 **ESP32-S3-RLCD-4.2**（400×300 ST7305 反射 LCD，16 MB Flash、8 MB PSRAM）。请准备一根**可传数据的 USB-C 线**；板子使用 ESP32-S3 原生 USB-Serial/JTAG，macOS 与 Windows 均免装额外串口驱动。

## 下载源与国内镜像

| 用途 | 地址 |
| --- | --- |
| 预编译固件（Release） | <https://github.com/lierth/today/releases> |
| 浏览器免装刷机工具（Chrome / Edge） | <https://espressif.github.io/esptool-js/> |
| Python 3 | <https://www.python.org/downloads/> |
| `uv`（推荐安装刷机/编译工具） | <https://docs.astral.sh/uv/> |
| Homebrew（macOS） | <https://brew.sh/>（国内镜像：<https://mirrors.ustc.edu.cn/help/brew.git.html>） |
| PyPI 国内镜像（esptool / PlatformIO） | 阿里云：<https://mirrors.aliyun.com/pypi/simple/>；中科大：<https://mirrors.ustc.edu.cn/pypi/simple/> |
| ESP32 平台包（首次编译自动拉取） | <https://github.com/pioarduino/platform-espressif32/releases/tag/54.03.20> |

## 三种从零刷入路径

### 方案一：浏览器直刷（零安装环境，最简单）

1. 在 [Releases](https://github.com/lierth/today/releases) 下载 `today-rlcd-1.0.0-full.bin`（USB 全量 `0x0` 刷机；同一发布包中的 `today-rlcd-1.0.0.bin` 仅用于 OTA 升级）。
2. 用 **Chrome 或 Edge** 打开 [esptool-js](https://espressif.github.io/esptool-js/)（Safari 不支持 Web Serial）。
3. 数据线连接板子并单击 `PWR` 开机 → 点击 **Connect** 选中串口。
4. 添加 `today-rlcd-1.0.0-full.bin`，Offset 填 **`0x0`** → 点击 **Program**。
5. 完成后长按 `PWR` 关机，再单击 `PWR` 开机（不要按 `BOOT`）。

### 方案二：命令行一键刷现成 `.bin`（无需编译）

**macOS / Linux**：

```sh
cd firmware
./flash.sh setup --esptool-only --mirror cn   # 安装 esptool（国内镜像）
./flash.sh doctor                             # 检查工具与串口
./flash.sh backup                             # 备份原厂 16 MB 闪存（强烈推荐）
./flash.sh flash-bin today-rlcd-1.0.0-full.bin
```

**Windows（PowerShell）**：

```powershell
cd firmware
.\flash.ps1 setup -EsptoolOnly -Mirror cn
.\flash.ps1 doctor
.\flash.ps1 backup
.\flash.ps1 flash-bin -Bin today-rlcd-1.0.0-full.bin
```

### 方案三：从源码编译并刷入（适合改板子代码）

**macOS / Linux**：

```sh
cd firmware
./flash.sh setup --mirror cn   # 安装 PlatformIO Core（国外网络可去掉 --mirror cn）
./flash.sh doctor
./flash.sh backup              # 首次刷机前备份原厂固件
./flash.sh flash --version 1.0.0  # 自动编译并上传（多串口时加 --port）
./flash.sh monitor             # 查看串口日志（115200）
./flash.sh merge               # 生成 dist/today-rlcd-merged.bin 供浏览器直刷
```

**Windows（PowerShell）**：

```powershell
cd firmware
.\flash.ps1 setup -Mirror cn
.\flash.ps1 doctor
.\flash.ps1 backup
.\flash.ps1 flash              # 多串口时加 -Port COMx
.\flash.ps1 merge
```

如需调试帧绘制耗时与按键日志，可运行：

```sh
pio run -e esp32-s3-devkitc1-n16r8-debug -t upload
```

常规上传会保留 NVS 中的 Wi-Fi 与配对信息；除非要恢复出厂，不要擦除闪存。

## 按键、下载模式与排错

| 按键 | 用途 |
| --- | --- |
| `PWR` | 单击上电，长按断电（非复位键） |
| `KEY` | 日程操作；运行时按住 3 秒开启配网热点 |
| `BOOT` | 运行时按住 3 秒重开配对码；上电时按住进入下载模式 |

**手动进入下载模式（自动上传失败时使用）**：

1. 长按 `PWR` 彻底关机。
2. 按住 `BOOT` 不松，同时单击 `PWR` 开机。
3. 继续按住 `BOOT` 约 2 秒后松开。
4. 重新执行上传 / 刷机命令，结束后长按 `PWR` 关机再单击正常开机。

**常见排错**：

- **找不到串口**：检查是否用了纯充电线；换一根数据线并确认板子已按 `PWR` 开机（macOS 为 `/dev/cu.usbmodem*`，Linux 为 `/dev/ttyACM*`，Windows 为 `COMx`）。
- **连不上 Wi-Fi**：ESP32-S3 仅支持 **2.4 GHz Wi-Fi**，不支持 5 GHz。
- **刷完屏幕不亮**：确认未按住 `BOOT`，长按 `PWR` 关机后重新单击上电。

## 配网、配对与后续 OTA 升级

- **配网配对**：刷机后长按 `KEY` 3 秒开启热点，连接后填写 2.4 GHz Wi-Fi（也可顺带填写远程服务端地址、设备 ID 与令牌）；局域网配对步骤见 [使用指南：连接显示屏](usage.md#连接显示屏)。
- **OTA 无线升级**：日常更新只需在网页「设置 → 设备」或 Mac「设置 → 设备」推送应用固件（`.bin`），无需再插 USB；完整合并镜像仅用于初次烧录或救砖。
