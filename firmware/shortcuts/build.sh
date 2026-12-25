#!/bin/sh
set -e
cd "$(dirname "$0")"
arm-none-eabi-gcc -mcpu=cortex-m4 -mthumb -Os -Wall -Wextra -ffreestanding -nostdlib -fno-builtin -fno-common -ffunction-sections \
  -Wl,--gc-sections -Wl,-e,mf_tick -Wl,--undefined=mf_boost -Wl,--undefined=mf_send -Wl,--undefined=mf_field -Wl,--undefined=mf_cfg \
  -Wl,--section-start=.cfg=0x08050a00 -Wl,-Ttext=0x08050a10 -Wl,--build-id=none shortcuts.c -o shortcuts.elf
arm-none-eabi-objcopy -O binary --gap-fill 0xff -j .cfg -j .text -j .rodata shortcuts.elf shortcuts.bin
python3 - <<'PY'
import json, subprocess
syms = {}
for l in subprocess.check_output(['arm-none-eabi-nm', 'shortcuts.elf'], text=True).splitlines():
    p = l.split()
    if len(p) == 3 and p[2] in ('mf_cfg', 'mf_tick', 'mf_boost', 'mf_send', 'mf_field'): syms[p[2]] = int(p[0], 16)
b = open('shortcuts.bin', 'rb').read()
b += b'\xff' * (-len(b) % 4)
json.dump({'addr': 0x08050a00, 'bytes': b.hex(), 'symbols': syms}, open('shortcuts.json', 'w'), indent=1)
print(len(b), 'bytes', {k: hex(v) for k, v in syms.items()})
PY
arm-none-eabi-objdump -h shortcuts.elf | grep -E "cfg|text|rodata|data|bss"
rm -f shortcuts.elf shortcuts.bin
