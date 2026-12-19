<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { ArrowDownToLine, ArrowUpToLine, Minus, Plus, ScanLine } from '@lucide/vue'
import type { Item, Span, Workbench } from './core'
import { inside, overlaps } from './core/annotations'
import { splitPoint, useEdges, type EdgeTarget } from './useEdges'
import ToolButton from './ToolButton.vue'
import { useLabelStyles } from './labelStyle'

const { w, locked, tool } = defineProps<{ w: Workbench; locked: boolean; tool: 'split' | 'select' }>()
const emit = defineEmits<{
  select: [id: string | null]
  added: [id: string]
  dragging: [value: boolean]
  adjust: [value: boolean]
  toast: [message: string]
}>()
const source = ref<HTMLElement>()
const labelStyles = useLabelStyles(w)
const scroll = ref<HTMLElement>()
const full = ref(false)
const preview = ref<Span>()
const size = ref(19)
const editing = computed(() => !locked && !preview.value)
const origin = computed(() => full.value ? 0 : w.range.start)
function invalidItem(span: Span, id?: string) {
  return !inside(span, w.range) || w.items.some(item => item.id !== id && overlaps(item, span))
}
const splitting = computed(() => editing.value && tool === 'split')
const cut = ref<ReturnType<typeof splitPoint>>()
watch([splitting, size, () => w.items], () => { cut.value = undefined })
function excludesItem(span: Span) {
  return w.items.some(item => !inside(item, span))
}
const edgeTarget = computed<EdgeTarget | undefined>(() => {
  if (locked) return
  if (preview.value) return {
    kind: 'range',
    span: preview.value,
    origin: 0,
    invalid: excludesItem,
    commit: span => { preview.value = span },
  }
  if (!editing.value || splitting.value) return
  const item = w.items.find(item => item.id === w.selectedId)
  if (!item) return
  return {
    kind: 'item',
    span: { start: item.start, end: item.end },
    origin: origin.value,
    invalid: span => invalidItem(span, item.id),
    commit: span => w.redraw(item.id, span.start, span.end),
  }
})
const { drag, target, handles, highlights, invalid, begin, move, release, cancel, paint } =
  useEdges(source, scroll, edgeTarget, value => emit('dragging', value))
watch(size, paint, { flush: 'post' })
const chars = computed(() => Array.from(w.doc!.text))
const range = computed(() => preview.value ? target.value ?? preview.value : w.range)
const rejectedRange = computed(() => invalid.value || (!!preview.value && excludesItem(range.value)))
const sections = computed(() => {
  const parts: (Span & { text: string; active?: boolean; item?: Item })[] = []
  function add(start: number, end: number, active = true, item?: Item) {
    if (start < end) parts.push({ start, end, active, item, text: chars.value.slice(start, end).join('') })
  }
  const { start, end } = range.value
  function gap(from: number, to: number) {
    add(from, Math.min(to, start), false)
    add(Math.max(from, start), Math.min(to, end))
    add(Math.max(from, end), to, false)
  }
  // 预览边界可能穿过命题，命题保持完整以免序号重复或换行位置改变。
  let pos = origin.value
  for (const item of w.items) {
    const moving = !preview.value && drag.value?.edge === 'start' && item.id === w.selectedId
    const left = moving && target.value && target.value.start >= pos ? target.value.start : item.start
    gap(pos, left)
    add(left, item.end, true, item)
    pos = item.end
  }
  gap(pos, full.value ? chars.value.length : end)
  return parts
})

let readingPosition = 0
async function show(all: boolean) {
  if (drag.value || full.value === all) return
  if (all) readingPosition = scroll.value?.scrollTop ?? 0
  full.value = all
  await nextTick()
  if (!scroll.value) return
  scroll.value.scrollTop = all ? 0 : readingPosition
  if (all) source.value?.querySelector('.inside')?.scrollIntoView({ block: 'nearest' })
}

let fullBeforeAdjust = false
function adjust(enabled: boolean) {
  if (enabled) fullBeforeAdjust = full.value
  preview.value = enabled ? { ...w.range } : undefined
  emit('adjust', enabled)
  show(enabled || fullBeforeAdjust).then(() => { if (enabled) jump('start') })
}

function jump(edge: 'start' | 'end') {
  scroll.value?.querySelector('[data-edge=' + edge + ']')?.scrollIntoView({ block: 'center' })
}

function apply() {
  const { start, end } = preview.value!
  if (w.setRange(start, end)) adjust(false)
}

function locate() {
  if (preview.value) adjust(false)
  nextTick(() => source.value?.querySelector('.selected')?.scrollIntoView({ block: 'nearest' }))
}

watch(() => w.doc?.id, () => {
  readingPosition = 0
  full.value = false
  if (scroll.value) scroll.value.scrollTop = 0
})
defineExpose({ locate, adjust })

// 序号用伪元素渲染，Range 的字符串仅包含原文，换行也按正文码点计数。
function selection() {
  const sel = window.getSelection()
  if (!sel?.rangeCount || sel.isCollapsed || !source.value) return
  const r = sel.getRangeAt(0)
  if (!source.value.contains(r.commonAncestorContainer)) return
  const before = document.createRange()
  before.selectNodeContents(source.value)
  before.setEnd(r.startContainer, r.startOffset)
  const start = origin.value + Array.from(before.toString()).length
  const end = start + Array.from(r.toString()).length
  if (start < end) return { start, end }
}

const drawing = ref<number>()
const invalidSelection = ref(false)
function checkSelection() {
  if (drawing.value === undefined) return
  const span = selection()
  invalidSelection.value = !!span && invalidItem(span)
}
let ignoreClick = false

function start(event: PointerEvent) {
  ignoreClick = false
  if (event.button === 0 && event.isPrimary && editing.value && !splitting.value) {
    drawing.value = event.pointerId
    invalidSelection.value = false
  }
}

function clearOnBlank(event: MouseEvent) {
  if (preview.value || drag.value || ignoreClick || selection()) return
  const element = event.target as HTMLElement
  if (element.matches('.paper-scroll, .paper, .surface, #source') && event.offsetX < element.clientWidth) {
    emit('select', null)
  }
}

function finish(event: PointerEvent) {
  if (drawing.value !== event.pointerId) return
  drawing.value = undefined
  const span = selection()
  if (!span || !editing.value || splitting.value) return
  window.getSelection()?.removeAllRanges()
  ignoreClick = true
  if (w.add(span.start, span.end)) emit('added', w.items.find(item => item.start === span.start)!.id)
}

function abort(event: Event) {
  if (event instanceof KeyboardEvent && event.key !== 'Escape') return
  if (drawing.value === undefined) return
  drawing.value = undefined
  ignoreClick = true
  window.getSelection()?.removeAllRanges()
}

function aim(event: MouseEvent, item?: Item) {
  cut.value = splitting.value && item && source.value
    ? splitPoint(source.value, item, event.clientX, event.clientY, origin.value)
    : undefined
}

function click(event: MouseEvent, item?: Item) {
  if (ignoreClick || preview.value || drag.value) return
  if (!splitting.value) {
    if (!selection()) emit('select', item?.id ?? null)
    return
  }
  aim(event, item)
  if (!item || !cut.value) {
    emit('toast', item ? '请在片段内部的两个字符之间拆分' : '请点击已标注的片段进行拆分')
    return
  }
  if (w.split(item.id, cut.value.at)) emit('select', item.id)
}

const events = new AbortController()
onMounted(() => {
  const options = { signal: events.signal }
  document.addEventListener('pointerup', finish, options)
  document.addEventListener('selectionchange', checkSelection, options)
  document.addEventListener('pointercancel', abort, options)
  window.addEventListener('blur', abort, options)
  window.addEventListener('keydown', abort, options)
})
onUnmounted(() => events.abort())
</script>

<template>
  <section class="reader panel" aria-label="文书阅读">
    <header class="pane-head row">
      <label class="full-toggle row">
        <input type="checkbox" :checked="full" :disabled="!!preview || !!drag" @change="show(!full)">
        显示全文
      </label>
      <div class="zoom row push">
        <ToolButton class="icon" label="缩小字号" hint="将原文字号减小一级"
                    :disabled-reason="size <= 15 ? '已是最小字号' : ''" @click="size--"><Minus /></ToolButton>
        <ToolButton label="还原字号" hint="恢复默认字号 19" @click="size = 19">{{ size }}</ToolButton>
        <ToolButton class="icon" label="放大字号" hint="将原文字号增大一级"
                    :disabled-reason="size >= 28 ? '已是最大字号' : ''" @click="size++"><Plus /></ToolButton>
      </div>
      <button v-if="!locked && !preview" class="outline" :disabled="!!drag" @click="adjust(true)"><ScanLine />调整裁判理由范围</button>
    </header>
    <div v-if="preview" class="notice">
      <span>拖动两端竖线调整裁判理由范围，已选 {{ range.end - range.start }} 字</span>
      <div class="row">
        <button class="outline" :disabled="!!drag" @click="jump('start')"><ArrowUpToLine />定位起点</button>
        <button class="outline" :disabled="!!drag" @click="jump('end')"><ArrowDownToLine />定位终点</button>
        <button class="outline" :disabled="!!drag" @click="preview = { ...w.range }">还原</button>
        <button class="push" :disabled="!!drag" @click="adjust(false)">取消</button>
        <button class="primary" :disabled="!!drag || locked" @click="apply">应用范围</button>
      </div>
    </div>
    <div ref="scroll" class="paper-scroll" @scroll="cut = undefined"
         @pointerdown.capture="ignoreClick = false" @click="clearOnBlank">
      <div class="paper">
        <h1>{{ w.doc!.title }}</h1>
        <div class="surface" :class="{ resizing: drag, invalid: rejectedRange, drawing: drawing !== undefined }">
          <div id="source" class="source-text" ref="source" :style="{ fontSize: size + 'px' }"
               :class="{ full, adjusting: preview, splitting, splittable: cut, rejected: drawing !== undefined && invalidSelection }" @pointerleave="cut = undefined"
               @pointerdown="start"><span v-for="part in sections" :key="part.start"
            :data-start="part.start" :data-id="part.item?.id" :style="part.item && labelStyles.get(part.item.label)"
            :data-number="part.item?.number ? 'P' + part.item.number : part.item?.label"
            :class="{ inside: part.active, selected: !preview && part.item?.id === w.selectedId }"
            @pointermove="aim($event, part.item)" @click="click($event, part.item)">{{ part.text }}</span></div>
          <div v-if="cut" class="cut" :data-split-at="cut.at"
               :style="{ left: cut.left+'px', top: cut.top+'px', height: cut.height+'px' }" />
          <div v-for="(box, index) in highlights" :key="index" :class="preview ? 'range-box' : 'ghost'"
               :style="{ top: box.y+'px', left: box.x+'px', width: box.width+'px', height: box.height+'px' }" />
          <div v-for="h in handles" :key="h.edge" :data-edge="h.edge" class="edge"
               :style="{ top: h.top+'px', left: h.left+'px', height: h.height+'px' }"
               @pointerdown.stop.prevent="begin($event, h.edge)" @pointermove="move"
               @pointerup="release" @lostpointercapture="cancel" @pointercancel="cancel" />
        </div>
      </div>
    </div>
    <span class="word-count">{{ full ? chars.length : range.end - range.start }} 字</span>
  </section>
</template>

<style scoped>
.surface { position: relative; isolation: isolate; --edge: var(--teal) }
.drag-map { position: absolute; inset: 0 0 auto; opacity: 0; user-select: none; cursor: ew-resize }
.notice .row { margin-top: 6px; gap: 5px; flex-wrap: wrap }
.notice .row button { padding-inline: 7px; min-height: 30px }
#source.adjusting { user-select: none; cursor: default }
#source.adjusting > span[data-id] { cursor: inherit }
#source.rejected ::selection { background: #ffc6c2; color: #8b1f19 }
#source.splitting { user-select: none; cursor: not-allowed }
#source.splitting > span[data-id], .resizing #source > span[data-id] { cursor: inherit }
#source.splittable > span[data-id] { cursor: url('/scissors.svg') 1 15, crosshair }
.cut {
  position: absolute;
  pointer-events: none;
  width: 2px;
  margin-left: -1px;
  background: #b13614;
  box-shadow: 0 0 0 1px white;
}
.cut::before, .cut::after {
  content: "";
  position: absolute;
  left: -4px;
  border: 5px solid transparent;
}
.cut::before { bottom: 100%; border-top-color: #b13614; margin-bottom: -5px }
.cut::after { top: 100%; border-bottom-color: #b13614; margin-top: -5px }
#source > span.selected { box-shadow: 0 0 0 2px var(--edge) }
.resizing #source { user-select: none; cursor: ew-resize }
.resizing.invalid #source { cursor: not-allowed }
.resizing #source > span.selected { background: none; box-shadow: none; border-color: transparent }
.surface.invalid { --edge: #b33730 }
.ghost, .range-box {
  position: absolute;
  pointer-events: none;
  background: color-mix(in srgb, var(--edge) 14%, transparent);
  box-shadow: 0 0 0 2px var(--edge);
  border-radius: 2px;
}
.range-box { z-index: -1 }
.edge {
  position: absolute;
  width: 7px;
  cursor: ew-resize;
  touch-action: none;
  user-select: none;
}
.edge::before {
  content: "";
  position: absolute;
  inset-block: -1px;
  width: 3px;
  border-radius: 2px;
  background: var(--edge);
  pointer-events: none;
}
.edge:hover::before, .resizing .edge::before { width: 5px; box-shadow: 0 0 0 1px white }
/* 热区向片段内部延展，外侧仍能紧贴边界起笔划选下一段。 */
.edge[data-edge=start] { margin-left: -1px }
.edge[data-edge=end] { margin-left: -6px }
.edge[data-edge=start]::before { left: 0 }
.edge[data-edge=end]::before { right: 0 }
.resizing .edge, .drawing .edge { pointer-events: none }
</style>
