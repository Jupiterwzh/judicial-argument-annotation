<script lang="ts">
let dismissTip: (() => void) | undefined
</script>

<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, useId, watch } from 'vue'

const props = defineProps<{
  label?: string
  hint?: string
  shortcut?: string
  explainOnClick?: boolean
  preferAbove?: boolean
  disabledReason?: string
}>()
const emit = defineEmits<{ click: [event: MouseEvent] }>()
const id = useId()
const button = ref<HTMLButtonElement>()
const tip = ref<HTMLElement>()
const visible = ref(false)
let timer: number | undefined
let events: AbortController | undefined
let pinned = false

function hide() {
  pinned = false
  window.clearTimeout(timer)
  visible.value = false
  events?.abort()
  if (dismissTip === hide) dismissTip = undefined
}

function position() {
  if (!button.value || !tip.value) return
  const { left, width, bottom, top } = button.value.getBoundingClientRect()
  const box = tip.value.getBoundingClientRect()
  if (button.value.classList.contains('entry') && left >= box.width + 16) {
    tip.value.style.left = left - box.width - 8 + 'px'
    const middle = (top + bottom - box.height) / 2
    tip.value.style.top = Math.max(8, Math.min(middle, window.innerHeight - box.height - 8)) + 'px'
    return
  }
  const x = Math.min(left + (width - box.width) / 2, window.innerWidth - box.width - 8)
  const toolbar = button.value.closest('.commands')
  const below = toolbar ? toolbar.getBoundingClientRect().bottom : bottom + 8
  const above = top - box.height - 8
  const y =
    (props.preferAbove && above >= 8) || below + box.height + 8 > window.innerHeight ? above : below
  tip.value.style.left = Math.max(8, x) + 'px'
  tip.value.style.top = Math.max(8, y) + 'px'
}

function show(delay: number) {
  dismissTip?.()
  dismissTip = hide
  events = new AbortController()
  const options = { signal: events.signal, capture: true }
  window.addEventListener(
    'scroll',
    () => {
      // 聚焦或悬停触发的自动滚动可能在提示开始计时后才送达。
      const anchor = button.value
      if (anchor?.matches(':hover, :focus-visible')) {
        const rect = anchor.getBoundingClientRect()
        if (
          anchor.contains(
            document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2),
          )
        ) {
          position()
          return
        }
      }
      hide()
    },
    options,
  )
  window.addEventListener('resize', hide, options)
  window.addEventListener('blur', hide, options)
  window.addEventListener('pointerdown', hide, options)
  window.addEventListener(
    'keydown',
    (event) => {
      if (event.key === 'Escape' && visible.value) event.stopImmediatePropagation()
      hide()
    },
    options,
  )
  timer = window.setTimeout(() => {
    visible.value = true
    nextTick(position)
  }, delay)
}

function hover(event: PointerEvent) {
  if (!event.buttons && event.pointerType !== 'touch') show(300)
}

function activate(event: MouseEvent) {
  hide()
  if (props.explainOnClick) {
    show(0)
    pinned = true
  }
  if (!props.disabledReason) emit('click', event)
}

watch(props, position, { flush: 'post' })
onBeforeUnmount(hide)
</script>

<template>
  <button
    ref="button"
    type="button"
    :aria-label="label"
    :aria-disabled="!!disabledReason"
    :aria-describedby="visible ? id : undefined"
    @pointerenter="hover"
    @pointerleave="!pinned && hide()"
    @focus="button?.matches(':focus-visible') && show(0)"
    @blur="hide"
    @click="activate"
  >
    <slot />
    <Teleport v-if="visible" to="body">
      <div :id="id" ref="tip" role="tooltip" class="tool-tip">
        <div v-if="label" class="row"
          ><strong>{{ label }}</strong
          ><kbd v-if="shortcut">{{ shortcut }}</kbd></div
        >
        <div
          ><slot name="hint">{{ disabledReason || hint }}</slot></div
        >
      </div>
    </Teleport>
  </button>
</template>

<style scoped>
.tool-tip {
  position: fixed;
  z-index: 20;
  pointer-events: none;
  width: max-content;
  max-width: min(244px, calc(100vw - 16px));
  overflow-wrap: anywhere;
  border-radius: 7px;
  padding: 9px 13px 10px;
  color: #d4e4ed;
  background: var(--ink);
  box-shadow: 0 4px 14px #162a4030;
  font-size: 13px;
  line-height: 1.65;
}
.tool-tip .row {
  margin-bottom: 3px;
  gap: 16px;
  color: white;
}
.tool-tip strong {
  font-size: 14px;
  font-weight: 600;
}
.tool-tip kbd {
  margin-left: auto;
  padding: 0 5px;
  font:
    12px/18px 'Segoe UI',
    sans-serif;
  border: 1px solid #7890a1;
  border-radius: 4px;
  color: #e5eef4;
}
</style>
