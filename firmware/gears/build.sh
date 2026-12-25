#!/bin/sh
set -e
cd "$(dirname "$0")"
arm-none-eabi-as -mcpu=cortex-m4 -mthumb gears.S -o gears.o
arm-none-eabi-ld -e auto_decide -Ttext=0x08050170 gears.o -o gears.elf
arm-none-eabi-objcopy -O binary gears.elf gears.bin
python3 - <<'PY'
import json, subprocess
syms = {}
for l in subprocess.check_output(['arm-none-eabi-nm', 'gears.elf'], text=True).splitlines():
    a, t, n = l.split()
    if n in ('mask', 'auto_decide', 'man_down', 'man_up', 'ble_gear'): syms[n] = int(a, 16)
b = open('gears.bin', 'rb').read()
b += b'\xff' * (-len(b) % 4)
json.dump({'addr': 0x08050170, 'bytes': b.hex(), 'symbols': syms}, open('gears.json', 'w'), indent=1)
print(len(b), 'bytes', {k: hex(v) for k, v in syms.items()})
PY
rm -f gears.o gears.elf gears.bin
