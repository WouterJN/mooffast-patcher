        .syntax unified
        .thumb
        .equ NOCHANGE, 0x080395d5
        .equ STORE,    0x08039b1f
        .equ CTX_REGION, 0x109
        .equ CTX_SPEED,  0x3ca
        .equ UP1,        0x10e
        .equ DOWN1,      0x126

        .text
        .org 0
mask:   .word 0x0000000f

        .macro ALLOWED reg
        ldr     r12, =mask
        ldrb    r12, [r12]
        push    {r0}
        sub     r0, \reg, #1
        lsr     r12, r12, r0
        pop     {r0}
        tst     r12, #1
        .endm

        .global auto_decide
        .thumb_func
auto_decide:
        ldrb    r3, [r6]
        cmp     r3, #5
        beq     invalid
        subs    r0, r3, #1
        cmp     r0, #3
        bhi     nochange
        ALLOWED r3
        beq     not_allowed

        ldrb    r0, [r4, #CTX_REGION]
        movs    r1, #6
        mla     r1, r1, r0, r4
        ldrh    r2, [r4, #CTX_SPEED]

        movs    r0, #1
1:      cmp     r0, r3
        bhs     up
        add     r12, r1, r0, lsl #1
        ldrh    r12, [r12, #(DOWN1 - 2)]
        cmp     r12, r2
        bhi     2f
        adds    r0, #1
        b       1b
2:
        mov     r12, r0
3:      ALLOWED r0
        bne     store_r0
        subs    r0, #1
        bne     3b

        movs    r0, #1
4:      cmp     r0, r3
        bhs     up
        ALLOWED r0
        bne     store_r0
        adds    r0, #1
        b       4b

up:
        adds    r0, r3, #1
5:      cmp     r0, #4
        bhi     nochange
        ALLOWED r0
        bne     6f
        adds    r0, #1
        b       5b
6:      add     r12, r1, r0, lsl #1
        ldrh    r12, [r12, #(UP1 - 4)]
        cmp     r2, r12
        bls     nochange
        b       store_r0

not_allowed:
        subs    r0, r3, #1
7:      cbz     r0, 8f
        ALLOWED r0
        bne     store_r0
        subs    r0, #1
        b       7b
8:      adds    r0, r3, #1
9:      cmp     r0, #4
        bhi     nochange
        ALLOWED r0
        bne     store_r0
        adds    r0, #1
        b       9b

invalid:
        movs    r0, #1
10:     ALLOWED r0
        bne     store_r0
        adds    r0, #1
        cmp     r0, #4
        bls     10b
        b       nochange

store_r0:
        mov     r3, r0
        ldr     r12, =STORE
        bx      r12
nochange:
        ldr     r12, =NOCHANGE
        bx      r12

        .global man_down
        .thumb_func
man_down:
        push    {r1, lr}
        mov     r1, r0
11:     subs    r0, #1
        beq     12f
        ALLOWED r0
        beq     11b
        uxtb    r0, r0
        pop     {r1, pc}
12:     subs    r0, r1, #1
        uxtb    r0, r0
        pop     {r1, pc}

        .global man_up
        .thumb_func
man_up:
        push    {r1, lr}
        mov     r1, r0
13:     adds    r0, #1
        cmp     r0, #4
        bhi     14f
        ALLOWED r0
        beq     13b
        uxtb    r0, r0
        pop     {r1, pc}
14:     adds    r0, r1, #1
        uxtb    r0, r0
        pop     {r1, pc}

        .global ble_gear
        .thumb_func
ble_gear:
        subs    r3, #1
        cmp     r3, #3
        bhi     15f
        adds    r3, #1
        ALLOWED r3
        sub     r3, r3, #1
        beq     16f
        cmp     r3, #3
        bx      lr
16:     movs    r3, #0xff
15:     cmp     r3, #3
        bx      lr

        .ltorg
