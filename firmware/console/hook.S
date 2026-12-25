    .syntax unified
    .cpu cortex-m4
    .thumb
    .section .text.hook, "ax"
    .global mf_unknown_hook
    .thumb_func
mf_unknown_hook:
    push    {r0-r3, r12, lr}
    mov     r0, r9
    bl      mf_console
    mov     r12, r0
    pop     {r0-r3}
    cmp     r12, #0
    pop     {r12, lr}
    beq     1f
    ldr     lr, =0x08038a3d
    bx      lr
1:  ldr.w   r3, [r8]
    bx      lr
    .ltorg

    .global mf_settings_hook
    .thumb_func
mf_settings_hook:
    push    {r4, lr}
    mov     r4, r0
    ldr     r3, =0x0802d761
    blx     r3
    movs    r1, #1
    strb    r1, [r4, #3]
    pop     {r4, pc}
    .ltorg
