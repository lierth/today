# Flashing Guide

[简体中文](../flashing.md) · English

Supported hardware: Waveshare **ESP32-S3-RLCD-4.2** (400×300 ST7305 reflective LCD, 16 MB Flash, 8 MB PSRAM). Use a **data-capable USB-C cable**. The board exposes native ESP32-S3 USB-Serial/JTAG, requiring no extra serial drivers on macOS or Windows.

## Downloads & Mirrors

| Purpose | URL |
| --- | --- |
| Prebuilt firmware (Releases) | <https://github.com/lierth/today/releases> |
| Browser flasher (Chrome / Edge) | <https://espressif.github.io/esptool-js/> |
| Python 3 | <https://www.python.org/downloads/> |
| `uv` (recommended tool installer) | <https://docs.astral.sh/uv/> |
| Homebrew (macOS) | <https://brew.sh/> (China mirror: <https://mirrors.ustc.edu.cn/help/brew.git.html>) |
| PyPI China mirrors (`esptool` / PlatformIO) | Aliyun: <https://mirrors.aliyun.com/pypi/simple/> · USTC: <https://mirrors.ustc.edu.cn/pypi/simple/> |
| ESP32 platform package (fetched on first build) | <https://github.com/pioarduino/platform-espressif32/releases/tag/54.03.20> |

## Three Ways to Flash from Scratch

### Option 1: Browser Flasher (Zero Local Setup)

1. Download `today-rlcd-1.0.0-full.bin` from [Releases](https://github.com/lierth/today/releases) (full USB flash at `0x0`; `today-rlcd-1.0.0.bin` in the same release is for OTA updates only).
2. Open [esptool-js](https://espressif.github.io/esptool-js/) in **Chrome or Edge** (Safari does not support Web Serial).
3. Connect the board, tap `PWR` to power on, click **Connect**, and pick the serial port.
4. Add `today-rlcd-1.0.0-full.bin` at offset **`0x0`** and click **Program**.
5. When done, hold `PWR` to power off, then tap `PWR` to boot normally (do not hold `BOOT`).

### Option 2: Flash Prebuilt `.bin` via CLI (No Compile)

**macOS / Linux**:

```sh
cd firmware
./flash.sh setup --esptool-only --mirror cn   # Install esptool (drop --mirror cn outside China)
./flash.sh doctor                             # Check tools and serial ports
./flash.sh backup                             # Back up stock 16 MB flash (recommended)
./flash.sh flash-bin today-rlcd-1.0.0-full.bin
```

**Windows (PowerShell)**:

```powershell
cd firmware
.\flash.ps1 setup -EsptoolOnly -Mirror cn
.\flash.ps1 doctor
.\flash.ps1 backup
.\flash.ps1 flash-bin -Bin today-rlcd-1.0.0-full.bin
```

### Option 3: Build & Flash from Source

**macOS / Linux**:

```sh
cd firmware
./flash.sh setup --mirror cn   # Install PlatformIO Core (drop --mirror cn outside China)
./flash.sh doctor
./flash.sh backup              # Back up stock firmware before first flash
./flash.sh flash --version 1.0.0  # Compile and upload (add --port if multiple ports exist)
./flash.sh monitor             # Serial monitor (115200)
./flash.sh merge               # Produce dist/today-rlcd-merged.bin for browser flashing
```

**Windows (PowerShell)**:

```powershell
cd firmware
.\flash.ps1 setup -Mirror cn
.\flash.ps1 doctor
.\flash.ps1 backup
.\flash.ps1 flash              # Add -Port COMx if multiple ports exist
.\flash.ps1 merge
```

For render timing and button-edge debug logs:

```sh
pio run -e esp32-s3-devkitc1-n16r8-debug -t upload
```

Normal uploads preserve Wi-Fi and pairing data in NVS. Do not erase flash unless performing a factory reset.

## Buttons, Download Mode & Troubleshooting

| Button | Function |
| --- | --- |
| `PWR` | Tap to power on, hold to power off (not a reset button) |
| `KEY` | Schedule actions; hold 3s while running to open provisioning hotspot |
| `BOOT` | Hold 3s while running to reopen pairing code; hold at power-on for download mode |

**Manual download mode (when auto-upload fails)**:

1. Hold `PWR` to power off completely.
2. Hold `BOOT` and tap `PWR` to power on.
3. Keep holding `BOOT` for ~2 seconds, then release.
4. Re-run the upload/flash command; afterward, hold `PWR` off and tap `PWR` to boot normally.

**Common issues**:

- **Serial port missing**: Charge-only USB cables lack data lines. Swap cables and ensure the board is powered on (macOS `/dev/cu.usbmodem*`, Linux `/dev/ttyACM*`, Windows `COMx`).
- **Wi-Fi won't connect**: ESP32-S3 supports **2.4 GHz Wi-Fi only** (not 5 GHz).
- **Blank screen after flashing**: Confirm `BOOT` is released; hold `PWR` off, then tap `PWR` to boot.

## Provisioning, Pairing & OTA Updates

- **Provisioning & pairing**: Hold `KEY` for 3s to open the hotspot and enter 2.4 GHz Wi-Fi (plus remote server URL, device ID, and token if applicable). For LAN pairing steps, see [Usage Guide: Pairing a Display](usage.md#pairing-a-display).
- **OTA updates**: For routine upgrades, push the app firmware (`.bin`) wirelessly from **Settings → Devices** on Web or Mac. Use the merged image only for initial flashing or recovery.
