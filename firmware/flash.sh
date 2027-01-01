#!/usr/bin/env bash
# flash.sh — setup, backup, build, flash and provision the Today RLCD firmware.
#
# Compatible with macOS Bash 3.2 and Linux Bash.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")"

ENV_NAME="esp32-s3-devkitc1-n16r8"
BUILD_DIR=".pio/build/${ENV_NAME}"
DIST_DIR="dist"
MERGED="${DIST_DIR}/today-rlcd-merged.bin"
CN_PYPI="https://mirrors.aliyun.com/pypi/simple/"
CN_PYPI_FALLBACK="https://mirrors.ustc.edu.cn/pypi/simple/"

PORT=""
SSID=""
PASS=""
SERVER=""
DEVICE=""
TOKEN=""
OUT_FILE=""
BIN_FILE=""
FW_VERSION=""
MIRROR="official"
ESPTOOL_ONLY=0
DRY_RUN=0
NO_INSTALL=0

usage() {
  cat <<'EOF'
Usage: ./flash.sh <command> [options]

Commands
  setup [--esptool-only] [--mirror cn|official] [--dry-run]
                          Install esptool (flash-only) or PlatformIO Core
  doctor                  Check pio/esptool and list serial ports
  backup [--port P] [--out FILE] [--dry-run]
                          Back up full 16 MB ESP32-S3 flash before flashing
  flash-bin <merged.bin> [--port P] [--dry-run]
                          Flash a prebuilt merged image at 0x0 via esptool
  build [--version VER]   Compile the firmware (pio run)
  flash [--port P] [--version VER]
                          Compile and upload over USB
  monitor [--port P]      Open the serial console (115200)
  merge [--version VER]   Write dist/today-rlcd-merged.bin for browser flashing
  provision --server URL --device ID --token T [--ssid S --pass P]
                          Send the credentials over the serial config window
  provision --dry-run ... Print the lines that would be sent (token masked)

Options
  --port P        Serial device (macOS /dev/cu.usbmodem*, Linux /dev/ttyACM*)
  --version VER   Firmware version to embed (exports TODAY_FW_VERSION; default 0.0.0-dev)
  --out FILE      Backup destination (default: dist/esp32s3-backup-YYYYMMDD-HHMMSS.bin)
  --esptool-only  With setup: install only esptool (no PlatformIO toolchain)
  --mirror M      With setup: official (default) or cn (Aliyun PyPI mirror)
  --ssid S        Wi-Fi SSID (optional)
  --pass P        Wi-Fi password (optional)
  --server URL    Server base, e.g. http://192.168.1.10:18680
  --device ID     Device id from Settings → 设备 (default: dev1)
  --token T       Device token from Settings → 设备
  --dry-run       Print planned commands without modifying system/serial port
  --no-install    Do not offer to install a missing tool

Notes
  * BOOT is a strapping pin: never hold it while powering on unless you want
    the download mode. For a normal boot just click PWR.
  * The board's USB port is the USB-Serial/JTAG one; a charge-only cable shows
    no serial device.
EOF
}

die() { printf 'flash.sh: %s\n' "$*" >&2; exit 1; }

have() { command -v "$1" >/dev/null 2>&1; }

pypi_index_url() {
  case "$MIRROR" in
    official) printf '' ;;
    cn) printf '%s' "$CN_PYPI" ;;
    *) die "unknown mirror: $MIRROR (expected official or cn)" ;;
  esac
}

pio_cmd() {
  if have pio; then
    pio "$@"
  elif [[ -x "${HOME}/.platformio/penv/bin/pio" ]]; then
    "${HOME}/.platformio/penv/bin/pio" "$@"
  else
    die "PlatformIO is not installed. Run: ./flash.sh setup --mirror cn   (or: brew install platformio)"
  fi
}

esptool_cmd() {
  if have esptool; then
    esptool "$@"
  elif have esptool.py; then
    esptool.py "$@"
  else
    pio_cmd pkg exec -- esptool.py "$@"
  fi
}

ports() {
  local found=()
  for p in /dev/cu.usbmodem* /dev/cu.usbserial* /dev/ttyACM* /dev/ttyUSB*; do
    [[ -e "$p" ]] && found+=("$p")
  done
  ((${#found[@]})) && printf '%s\n' "${found[@]}"
  return 0
}

pick_port() {
  if [[ -n "$PORT" ]]; then
    printf '%s' "$PORT"
    return
  fi
  local list
  list="$(ports)"
  local count
  count="$(printf '%s' "$list" | grep -c . || true)"
  if [[ "$count" == "1" ]]; then
    printf '%s' "$list"
    return
  fi
  if [[ "$count" == "0" ]]; then
    die "no serial port found (/dev/cu.usbmodem* or /dev/ttyACM*). Is the USB-C cable a data cable, and is the board powered on (click PWR)?"
  fi
  printf 'several serial ports:\n%s\n' "$list" >&2
  die "pick one with --port"
}

cmd_setup() {
  local index
  index="$(pypi_index_url)"
  local pkg="platformio"
  [[ "$ESPTOOL_ONLY" == "1" ]] && pkg="esptool"

  local mode="command"
  local display_cmd=""
  if have uv; then
    mode="uv"
    if [[ -n "$index" ]]; then
      display_cmd="UV_DEFAULT_INDEX=${index} uv tool install ${pkg}"
    else
      display_cmd="uv tool install ${pkg}"
    fi
  elif have python3; then
    mode="pip"
    if [[ -n "$index" ]]; then
      display_cmd="python3 -m pip install --user -i ${index} ${pkg}"
    else
      display_cmd="python3 -m pip install --user ${pkg}"
    fi
  elif [[ "$(uname -s)" == "Darwin" && "$ESPTOOL_ONLY" == "0" && -x "$(command -v brew 2>/dev/null || true)" ]]; then
    mode="brew"
    display_cmd="brew install platformio"
  else
    if [[ "$DRY_RUN" == "1" ]]; then
      if [[ -n "$index" ]]; then
        printf 'dry-run: install uv or python3 first, then run:\n  UV_DEFAULT_INDEX=%s uv tool install %s\n' "$index" "$pkg"
      else
        printf 'dry-run: install uv or python3 first, then run:\n  uv tool install %s\n' "$pkg"
      fi
      [[ "$(uname -s)" == "Darwin" && "$ESPTOOL_ONLY" == "0" ]] && printf '  (or on macOS: brew install platformio)\n'
      return 0
    fi
    die "neither uv nor python3 found. Install uv (https://docs.astral.sh/uv/) or Python 3 (https://www.python.org/downloads/)"
  fi

  if [[ "$DRY_RUN" == "1" ]]; then
    printf 'dry-run: %s\n' "$display_cmd"
    if [[ "$MIRROR" == "cn" ]]; then
      printf 'fallback PyPI mirror: %s\n' "$CN_PYPI_FALLBACK"
    fi
    return 0
  fi

  printf 'installing %s (%s mirror)…\n' "$pkg" "$MIRROR"
  case "$mode" in
    uv)
      if [[ -n "$index" ]]; then
        UV_DEFAULT_INDEX="$index" uv tool install "$pkg"
      else
        uv tool install "$pkg"
      fi
      ;;
    pip)
      if [[ -n "$index" ]]; then
        python3 -m pip install --user -i "$index" "$pkg"
      else
        python3 -m pip install --user "$pkg"
      fi
      ;;
    brew)
      brew install platformio
      ;;
  esac
  if [[ "$MIRROR" == "cn" ]]; then
    printf 'done (if Aliyun times out, retry with USTC: %s)\n' "$CN_PYPI_FALLBACK"
  else
    printf 'done\n'
  fi
}

cmd_doctor() {
  local problems=0
  printf 'Today RLCD firmware doctor\n\n'
  if have pio; then
    printf 'pio        %s (%s)\n' "$(pio --version 2>/dev/null | head -1)" "$(command -v pio)"
  elif [[ -x "${HOME}/.platformio/penv/bin/pio" ]]; then
    printf 'pio        %s\n' "${HOME}/.platformio/penv/bin/pio"
  else
    printf 'pio        MISSING — run: ./flash.sh setup --mirror cn   (optional if flashing prebuilt .bin)\n'
    problems=$((problems + 1))
  fi

  if [[ -d "${HOME}/.platformio" ]]; then
    printf 'platformio %s\n' "${HOME}/.platformio"
  else
    printf 'platformio no ~/.platformio yet; the first `pio run` downloads the toolchain\n'
  fi

  local list
  list="$(ports)"
  if [[ -n "$list" ]]; then
    printf 'serial     %s\n' "$list"
  else
    printf 'serial     none — plug the board into USB and click PWR\n'
    printf '           (charge-only cables never appear as /dev/cu.usbmodem* or /dev/ttyACM*)\n'
  fi

  if have esptool || have esptool.py; then
    printf 'esptool    %s (standalone)\n' "$(command -v esptool || command -v esptool.py)"
  else
    printf 'esptool    not global; run: ./flash.sh setup --esptool-only --mirror cn\n'
  fi

  printf '\nWeb Serial (optional): Chrome or Edge at https://espressif.github.io/esptool-js/\n'

  if have python3; then
    if python3 test/check_partitions.py >/tmp/today-partitions.$$ 2>&1; then
      printf 'partitions %s\n' "$(tail -1 /tmp/today-partitions.$$)"
    else
      printf 'partitions FAIL\n'
      cat /tmp/today-partitions.$$
      problems=$((problems + 1))
    fi
    rm -f /tmp/today-partitions.$$
  fi

  if [[ "$problems" != "0" ]]; then
    exit 1
  fi
}

cmd_backup() {
  local out="$OUT_FILE"
  if [[ -z "$out" ]]; then
    out="${DIST_DIR}/esp32s3-backup-$(date +%Y%m%d-%H%M%S).bin"
  fi
  if [[ "$DRY_RUN" == "1" ]]; then
    local p="${PORT:-<port>}"
    printf 'dry-run: esptool --chip esp32s3 --port %s --baud 921600 read_flash 0x0 0x1000000 %s\n' "$p" "$out"
    return 0
  fi
  local port
  port="$(pick_port)"
  mkdir -p "$(dirname "$out")"
  printf 'backing up 16 MB flash from %s -> %s\n' "$port" "$out"
  esptool_cmd --chip esp32s3 --port "$port" --baud 921600 read_flash 0x0 0x1000000 "$out"
  printf 'saved %s (%s bytes)\n' "$out" "$(wc -c <"$out" | tr -d ' ')"
}

cmd_flash_bin() {
  [[ -n "$BIN_FILE" ]] || die "flash-bin needs a firmware path: ./flash.sh flash-bin dist/today-rlcd-merged.bin"
  if [[ "$DRY_RUN" == "1" ]]; then
    local p="${PORT:-<port>}"
    printf 'dry-run: esptool --chip esp32s3 --port %s --baud 921600 write_flash -z 0x0 %s\n' "$p" "$BIN_FILE"
    return 0
  fi
  [[ -f "$BIN_FILE" ]] || die "firmware file not found: $BIN_FILE"
  local port
  port="$(pick_port)"
  printf 'flashing %s -> %s at offset 0x0\n' "$BIN_FILE" "$port"
  esptool_cmd --chip esp32s3 --port "$port" --baud 921600 write_flash -z 0x0 "$BIN_FILE"
}

cmd_build() {
  if have python3; then
    python3 test/check_partitions.py || die "partitions.csv is inconsistent; fix it before building"
  fi
  if [[ -n "$FW_VERSION" ]]; then
    TODAY_FW_VERSION="$FW_VERSION" pio_cmd run -e "$ENV_NAME"
  else
    pio_cmd run -e "$ENV_NAME"
  fi
}

cmd_flash() {
  local port
  port="$(pick_port)"
  if [[ -n "$FW_VERSION" ]]; then
    TODAY_FW_VERSION="$FW_VERSION" pio_cmd run -e "$ENV_NAME" -t upload --upload-port "$port"
  else
    pio_cmd run -e "$ENV_NAME" -t upload --upload-port "$port"
  fi
}

cmd_monitor() {
  local port
  port="$(pick_port)"
  pio_cmd device monitor -e "$ENV_NAME" --port "$port"
}

cmd_merge() {
  cmd_build
  mkdir -p "$DIST_DIR"
  # Do not hand-write offsets: reuse exactly what `pio upload` writes, plus
  # the application image at its partition offset from the same metadata.
  local meta
  meta="$(mktemp -t today-meta.XXXXXX)"
  pio_cmd project metadata --json-output >"$meta"
  # The app offset is read from the partition table, not hard-coded: it is
  # the ota_0 start (0x10000 with the current partitions.csv).
  local args_file="${meta}.args"
  # A foreground heredoc also works with macOS's Bash 3.2 and propagates errors.
  if ! python3 - "$meta" "$ENV_NAME" "$(pwd)/partitions.csv" "$BUILD_DIR/firmware.bin" >"$args_file" <<'PY'
import csv, json, sys
meta, env, partitions, app_path = sys.argv[1:5]
app_offset = next(
    row[3].strip() for row in csv.reader(open(partitions))
    if len(row) >= 4 and not row[0].strip().startswith('#') and row[1].strip() == 'app'
)
data = json.load(open(meta))[env]
images = list(data.get("extra", {}).get("flash_images", []))
images.append({"offset": app_offset, "path": app_path})
for image in images:
    print(str(image["offset"]) + "\t" + image["path"])
PY
  then
    rm -f "$meta" "$args_file"
    return 1
  fi
  local args=()
  while IFS=$'\t' read -r offset path; do
    [[ -n "$offset" ]] && args+=("$offset" "$path")
  done < "$args_file"
  rm -f "$meta" "$args_file"
  esptool_cmd --chip esp32s3 merge_bin \
    --flash_mode keep \
    --flash_freq keep \
    --flash_size keep \
    --output "$MERGED" \
    "${args[@]}"
  printf '\nwrote %s (%s bytes)\n' "$MERGED" "$(wc -c <"$MERGED" | tr -d ' ')"
  printf 'flash it with: ./flash.sh flash-bin %s\n' "$MERGED"
}

mask_token() {
  local t="$1"
  if ((${#t} <= 6)); then
    printf '***'
  else
    printf '%s…%s' "${t:0:3}" "${t: -3}"
  fi
}

provision_lines() {
  [[ -n "$SSID" ]] && printf 'wifi %s %s\n' "$SSID" "$PASS"
  [[ -n "$SERVER" ]] && printf 'server %s\n' "$SERVER"
  [[ -n "$DEVICE" ]] && printf 'device %s\n' "$DEVICE"
  [[ -n "$TOKEN" ]] && printf 'token %s\n' "$TOKEN"
  printf 'show\n'
}

cmd_provision() {
  if [[ "$DRY_RUN" == "1" ]]; then
    printf 'would send over serial (token and password masked):\n'
    provision_lines | sed -E 's/^(token ).*/\1***/; s/^(wifi [^ ]+ ).*/\1***/'
    return 0
  fi
  [[ -n "$SERVER" ]] || die "provision needs --server (e.g. http://192.168.1.10:18680)"
  [[ -n "$TOKEN" ]] || die "provision needs --token (Settings → 设备 → 生成 token)"
  [[ -n "$DEVICE" ]] || DEVICE=dev1

  local port
  port="$(pick_port)"
  printf 'Using %s\n' "$port"
  printf 'Long-press PWR to power off, then click PWR to power on without holding BOOT; an unconfigured board opens a 10-minute serial window.\n'
  read -r -p 'Press Enter once the banner "Today firmware" appears…' _ || true

  # termios only: 115200 8N1, raw, no echo. No new dependency.
  local before
  before="$(stty -g -f "$port")"
  trap 'stty -f "$port" "$before" 2>/dev/null || true' EXIT
  stty -f "$port" 115200 raw -echo -hupcl

  exec 3>"$port"
  while IFS= read -r line; do
    printf '%s\n' "$line" >&3
    sleep 0.2
  done < <(provision_lines)
  printf 'sent. Reading `show` output for 2 s…\n'
  sleep 2
  exec 3>&-
  # Read back whatever the board printed; this never repeats the token.
  timeout 2 cat "$port" | tail -20 || true
  printf '\nIf the banner shows token=(set) and the right ssid/server, provisioning is done.\n'
}

# --- arg parsing -----------------------------------------------------------
[[ $# -gt 0 ]] || { usage; exit 1; }
CMD="$1"
shift
while [[ $# -gt 0 ]]; do
  case "$1" in
    --port) PORT="${2:-}"; shift 2 ;;
    --version) FW_VERSION="${2:-}"; shift 2 ;;
    --out) OUT_FILE="${2:-}"; shift 2 ;;
    --mirror) MIRROR="${2:-}"; shift 2 ;;
    --esptool-only) ESPTOOL_ONLY=1; shift ;;
    --ssid) SSID="${2:-}"; shift 2 ;;
    --pass) PASS="${2:-}"; shift 2 ;;
    --server) SERVER="${2:-}"; shift 2 ;;
    --device) DEVICE="${2:-}"; shift 2 ;;
    --token) TOKEN="${2:-}"; shift 2 ;;
    --dry-run) DRY_RUN=1; shift ;;
    --no-install) NO_INSTALL=1; shift ;;
    -h|--help|help) usage; exit 0 ;;
    -*) die "unknown option: $1 (try --help)" ;;
    *)
      if [[ "$CMD" == "flash-bin" && -z "$BIN_FILE" ]]; then
        BIN_FILE="$1"
        shift
      else
        die "unexpected argument: $1 (try --help)"
      fi
      ;;
  esac
done

case "$CMD" in
  setup) cmd_setup ;;
  doctor) cmd_doctor ;;
  backup) cmd_backup ;;
  flash-bin) cmd_flash_bin ;;
  build) cmd_build ;;
  flash) cmd_flash ;;
  monitor) cmd_monitor ;;
  merge) cmd_merge ;;
  provision) cmd_provision ;;
  -h|--help|help) usage ;;
  *) usage; die "unknown command: $CMD" ;;
esac
