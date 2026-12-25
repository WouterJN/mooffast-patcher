#!/bin/sh
set -e
cd "$(dirname "$0")"
arm-none-eabi-gcc -mcpu=cortex-m4 -mthumb -Os -ffreestanding -nostdlib -fno-builtin -fno-common -ffunction-sections \
  -Wl,--gc-sections -Wl,-e,mf_unknown_hook -Wl,--undefined=mf_settings_hook -Wl,-Ttext=0x08050400 -Wl,--build-id=none hook.S console.c -o console.elf
arm-none-eabi-objcopy -O binary -j .text -j .rodata console.elf console.bin
python3 - <<'PY'
import json, subprocess
syms = {}
for l in subprocess.check_output(['arm-none-eabi-nm', 'console.elf'], text=True).splitlines():
    p = l.split()
    if len(p) == 3 and p[2] in ('mf_unknown_hook', 'mf_console', 'mf_settings_hook'): syms[p[2]] = int(p[0], 16)
b = open('console.bin', 'rb').read()
b += b'\xff' * (-len(b) % 4)
json.dump({'addr': 0x08050400, 'bytes': b.hex(), 'symbols': syms}, open('console.json', 'w'), indent=1)
print(len(b), 'bytes', {k: hex(v) for k, v in syms.items()})
PY
arm-none-eabi-objdump -h console.elf | grep -E "text|rodata|data|bss"
rm -f console.elf console.bin
