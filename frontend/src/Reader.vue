<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { ArrowDownToLine, ArrowUpToLine, Minus, Plus, ScanLine } from '@lucide/vue'
import type { Item, Segment, Span, Workbench } from './core'
import { inside, overlaps } from './core/annotations'
import { rangeNoticeKey, sameItem } from './core/adjudication'
import { spanRects, splitPoint, useEdges, type EdgeTarget } from './useEdges'
import ToolButton from './ToolButton.vue'
import { useLabelStyles } from './labelStyle'

const { w, tool } = defineProps<{
  w: Workbench
  tool: 'split' | 'select'
}>()
const emit = defineEmits<{
  select: [id: string | null]
  locate: [id: string]
  added: [id: string]
  dragging: [value: boolean]
  adjust: [value: boolean]
  toast: [message: string]
  group: [id: string]
}>()
const source = ref<HTMLElement>()
const labelStyles = useLabelStyles(w)
const scroll = ref<HTMLElement>()
const full = ref(false)
const preview = ref<Span>()
const focus = ref<Span>()
const candidates = ref<Segment[]>()
const size = ref(19)
const editing = computed(() => w.canEditItems && !preview.value)
const origin = computed(() => (full.value ? 0 : w.range.start))
function invalidItem(span: Span, id?: string) {
  return !inside(span, w.range) || w.items.some((item) => item.id !== id && overlaps(item, span))
}
const splitting = computed(() => editing.value && tool === 'split')
const cut = ref<ReturnType<typeof splitPoint>>()
watch([splitting, size, () => w.items], () => {
  cut.value = undefined
})
function excludesItem(span: Span) {
  return w.items.some((item) => !inside(item, span))
}
const edgeTarget = computed<EdgeTarget | undefined>(() => {
  if (!w.editable) return
  if (preview.value)
    return {
      kind: 'range',
      span: preview.value,
      origin: 0,
      invalid: excludesItem,
      commit: (span) => {
        if (w.checkRange(span)) preview.value = span
      },
    }
  if (!editing.value || splitting.value) return
  const item = w.items.find((item) => item.id === w.selectedId)
  if (!item) return
  return {
    kind: 'item',
    span: { start: item.start, end: item.end },
    origin: origin.value,
    invalid: (span) => invalidItem(span, item.id),
    commit: (span) => w.redraw(item.id, span.start, span.end),
  }
})
const { drag, target, handles, highlights, invalid, begin, move, release, cancel, paint } =
  useEdges(source, scroll, edgeTarget, (value) => emit('dragging', value))
watch(size, paint, { flush: 'post' })
const chars = computed(() => Array.from(w.doc!.text))
const range = computed(() => (preview.value ? (target.value ?? preview.value) : w.range))
const count = computed(() => range.value.end - range.value.start)
const outside = computed(() => (w.review ? w.items.filter((item) => !inside(item, w.range)) : []))
const noticeKey = computed(() => w.doc && rangeNoticeKey(w.doc))
const dismissed = ref(new Set<string>())
const showNotice = computed(() => {
  const key = noticeKey.value
  if (!key || dismissed.value.has(key)) return false
  try {
    return localStorage.getItem(key) !== '1'
  } catch {
    return true
  }
})

function dismissNotice() {
  const key = noticeKey.value
  if (!key) return
  dismissed.value.add(key)
  try {
    localStorage.setItem(key, '1')
  } catch {
    // 禁用本地存储时，本页内仍记住已关闭的提醒。
  }
}

type Run = {
  start: number
  active: boolean
  text: string
  focused?: boolean
  previewLabel?: string
  first?: boolean
}
type Part = Run & { item?: Item; runs?: Run[]; emphasized?: boolean }
type Section = { start: number; group?: string; number?: number; parts: Part[] }
const sections = computed(() => {
  const parts: Part[] = []
  const groups = preview.value ? [] : w.pending
  const boundaries = [
    range.value.start,
    range.value.end,
    ...groups.flatMap(({ start, end }) => [start, end]),
  ]
  const items = candidates.value
  const highlighted = items ? undefined : focus.value
  if (highlighted) boundaries.push(highlighted.start, highlighted.end)
  for (const item of items ?? []) boundaries.push(item.start, item.end)
  boundaries.sort((a, b) => a - b)
  function add(from: number, to: number, item?: Item, emphasized = false) {
    if (from >= to) return
    const runs: Run[] = []
    let left = from
    for (const right of [...boundaries.filter((point) => point > from && point < to), to]) {
      if (left === right) continue
      const span = { start: left, end: right }
      const match = item ? undefined : items?.find((entry) => inside(span, entry))
      runs.push({
        start: left,
        active: inside(span, range.value),
        focused: highlighted && inside(span, highlighted),
        previewLabel: match?.labels.at(-1),
        first: match?.start === left,
        text: chars.value.slice(left, right).join(''),
      })
      left = right
    }
    // 预览边界穿过命题时只拆分文字样式，编号和选中状态仍归同一片段。
    if (!item) parts.push(...runs)
    else if (runs.length === 1) parts.push({ ...runs[0], item, emphasized })
    else
      parts.push({
        start: from,
        active: false,
        text: '',
        item,
        emphasized,
        runs,
      })
  }
  let pos = origin.value
  for (const item of w.items) {
    if (!full.value && !inside(item, w.range)) continue
    const candidate = items?.find((entry) => overlaps(item, entry))
    if (candidate && !sameItem(item, candidate)) continue
    const moving = !preview.value && drag.value?.edge === 'start' && item.id === w.selectedId
    const left =
      moving && target.value && target.value.start >= pos ? target.value.start : item.start
    add(pos, left)
    add(left, item.end, item, !!candidate)
    pos = item.end
  }
  add(pos, full.value ? chars.value.length : w.range.end)
  const result: Section[] = []
  for (const part of parts) {
    const group = groups.find(({ start, end }) => start <= part.start && part.start < end)
    const previous = result.at(-1)
    if (previous && previous.group === group?.id) previous.parts.push(part)
    else
      result.push({
        start: part.start,
        group: group?.id,
        number:
          group?.start === part.start
            ? w.groups.findIndex((g) => g.id === group.id) + 1
            : undefined,
        parts: [part],
      })
  }
  return result
})

let readingPosition = 0
async function show(all: boolean) {
  if (drag.value || full.value === all) return
  if (!all && locating.value) clearFocus()
  if (all) readingPosition = scroll.value?.scrollTop ?? 0
  full.value = all
  await nextTick()
  if (!scroll.value) return
  scroll.value.scrollTop = all ? 0 : readingPosition
  if (all) source.value?.querySelector('.inside')?.scrollIntoView({ block: 'nearest' })
}

let fullBeforeAdjust = false
function adjust(enabled: boolean) {
  if (enabled && !preview.value) fullBeforeAdjust = full.value
  clearFocus()
  previewItems()
  preview.value = enabled ? { ...w.range } : undefined
  emit('adjust', enabled)
  show(enabled || fullBeforeAdjust).then(() => {
    if (enabled) jump('start')
  })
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
  clearFocus()
  const item = w.items.find((entry) => entry.id === w.selectedId)
  if (item && !inside(item, w.range)) show(true)
  nextTick(() => source.value?.querySelector('.selected')?.scrollIntoView({ block: 'nearest' }))
}

const locating = ref<string>()
const fading = ref(false)
const frames = ref<DOMRect[]>([])
let fadeTimer: number | undefined
let focusTimer: number | undefined
function clearFocus() {
  window.clearTimeout(fadeTimer)
  window.clearTimeout(focusTimer)
  locating.value = undefined
  fading.value = false
  frames.value = []
  focus.value = undefined
}

// 已确认范围可能横穿编辑后的命题，定位框不改变文字节点和浏览器选区。
function paintFrames() {
  const element = source.value
  const group = locating.value && w.groups.find(({ id }) => id === locating.value)
  if (!element || !group || !group.confirmed) return
  const box = element.getBoundingClientRect()
  const height = size.value * 1.8
  const pad = size.value * 0.16
  frames.value = spanRects(element, group.span).map(
    (r) =>
      new DOMRect(
        r.left - box.left - pad,
        r.top - box.top + (r.height - height) / 2,
        r.width + 2 * pad,
        height,
      ),
  )
}
const observer = new ResizeObserver(paintFrames)
onMounted(() => observer.observe(source.value!))
onUnmounted(() => {
  observer.disconnect()
  clearFocus()
})
watch([sections, size], paintFrames, { flush: 'post' })

function compare(span?: Span, groupId?: string) {
  clearFocus()
  previewItems()
  if (!span) return
  if (!inside(span, w.range)) show(true)
  if (groupId) {
    locating.value = groupId
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (!reduce) fadeTimer = window.setTimeout(() => (fading.value = true), 1000)
    focusTimer = window.setTimeout(clearFocus, reduce ? 1000 : 1400)
  } else focus.value = span
  nextTick(async () => {
    if (groupId) {
      paintFrames()
      await nextTick()
    }
    const parts = scroll.value?.querySelectorAll('.focused, .group-focus')
    if (!parts?.length || !scroll.value) return
    const first = parts[0].getBoundingClientRect()
    const last = parts[parts.length - 1].getBoundingClientRect()
    const viewport = scroll.value.getBoundingClientRect()
    const space = viewport.height - (last.bottom - first.top)
    scroll.value.scrollTop += first.top - viewport.top - Math.max(0, space / 2)
  })
}

function previewItems(items?: Segment[]) {
  candidates.value = items
  if (!items) return
  clearFocus()
  if (items.some((item) => !inside(item, w.range))) show(true)
  nextTick(() =>
    source.value?.querySelector('[data-preview],.emphasized')?.scrollIntoView({ block: 'nearest' }),
  )
}

watch(
  () => w.doc?.id,
  () => {
    readingPosition = 0
    previewItems()
    clearFocus()
    full.value = false
    if (scroll.value) scroll.value.scrollTop = 0
  },
)
defineExpose({ locate, adjust, compare, previewItems })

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

watch(
  () => w.resolving,
  (resolving) => {
    // 进入编辑时，浏览器会把在旧选区内开始的划选当成拖放。
    if (!resolving && selection()) window.getSelection()?.removeAllRanges()
  },
)

const drawing = ref<number>()
const invalidSelection = ref(false)
const direction = ref<'above' | 'below'>()
let hintTimer: number | undefined
let rangePulses: Animation[] = []

function onScroll() {
  cut.value = undefined
  direction.value = undefined
}

function clearRangeHint() {
  window.clearTimeout(hintTimer)
  direction.value = undefined
  for (const pulse of rangePulses) pulse.cancel()
  rangePulses = []
}

function hintRange() {
  const parts = source.value?.querySelectorAll('.inside')
  const viewport = scroll.value?.getBoundingClientRect()
  if (!parts?.length || !viewport) return
  if (parts[0].getBoundingClientRect().top >= viewport.bottom) direction.value = 'below'
  if (parts[parts.length - 1].getBoundingClientRect().bottom <= viewport.top)
    direction.value = 'above'
  if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    rangePulses = Array.from(parts, (part) => {
      const backgroundColor = part.hasAttribute('data-id')
        ? 'color-mix(in srgb, var(--tint) 50%, #a7e7da)'
        : '#a7e7da'
      return part.animate([{ offset: 0.5, backgroundColor }], {
        duration: 620,
        iterations: 2,
        easing: 'ease-in-out',
      })
    })
  }
  hintTimer = window.setTimeout(clearRangeHint, 2200)
}

watch([full, preview, drag, () => tool, () => w.doc?.id, () => w.items], clearRangeHint)
onUnmounted(clearRangeHint)

function checkSelection() {
  if (drawing.value === undefined) return
  const span = selection()
  invalidSelection.value = !!span && invalidItem(span)
}
let ignoreClick = false

function start(event: PointerEvent) {
  clearRangeHint()
  if (locating.value) clearFocus()
  ignoreClick = false
  if (event.button === 0 && event.isPrimary && editing.value && !splitting.value) {
    drawing.value = event.pointerId
    invalidSelection.value = false
  }
}

function clearOnBlank(event: MouseEvent) {
  if (preview.value || drag.value || ignoreClick || selection()) return
  const element = event.target as HTMLElement
  if (
    element.matches('.paper-scroll, .paper, .surface, #source') &&
    event.offsetX < element.clientWidth
  ) {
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
  if (w.add(span.start, span.end))
    emit('added', w.items.find((item) => item.start === span.start)!.id)
  else if (full.value && !inside(span, w.range)) hintRange()
}

function abort(event: Event) {
  if (event instanceof KeyboardEvent && event.key !== 'Escape') return
  if (drawing.value === undefined) return
  drawing.value = undefined
  ignoreClick = true
  window.getSelection()?.removeAllRanges()
}

function aim(event: MouseEvent, item?: Item) {
  cut.value =
    splitting.value && item && source.value
      ? splitPoint(source.value, item, event.clientX, event.clientY, origin.value)
      : undefined
}

function click(event: MouseEvent, item?: Item, group?: string) {
  if (ignoreClick || preview.value || drag.value) return
  if (!splitting.value) {
    if (!selection()) {
      if (group) emit('group', group)
      else emit('select', item?.id ?? null)
    }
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
        <input
          type="checkbox"
          :checked="full"
          :disabled="!!preview || !!drag"
          @change="show(!full)"
        />
        显示全文
      </label>
      <div class="zoom row push">
        <ToolButton
          class="icon"
          label="缩小字号"
          hint="将原文字号减小一级"
          :disabled-reason="size <= 15 ? '已是最小字号' : ''"
          @click="size--"
          ><Minus
        /></ToolButton>
        <ToolButton label="还原字号" hint="恢复默认字号 19" @click="size = 19">{{
          size
        }}</ToolButton>
        <ToolButton
          class="icon"
          label="放大字号"
          hint="将原文字号增大一级"
          :disabled-reason="size >= 28 ? '已是最大字号' : ''"
          @click="size++"
          ><Plus
        /></ToolButton>
      </div>
      <button v-if="w.editable && !preview" class="outline" :disabled="!!drag" @click="adjust(true)"
        ><ScanLine />调整裁判理由范围</button
      >
    </header>
    <div v-if="showNotice && !preview" class="notice row">
      <span>各份提交的裁判理由范围不同，默认取最早起点到最晚终点。请核对，必要时可调整范围。</span>
      <button class="outline push" @click="dismissNotice">好的</button>
    </div>
    <div v-if="!preview && outside.length" class="notice row overflow-note">
      <span>{{ outside.length }} 条标注超出裁判理由范围，请在定稿前处理。</span>
      <button class="outline push" :disabled="!!drag" @click="emit('locate', outside[0].id)"
        >定位越界片段</button
      >
    </div>
    <div v-if="preview" class="notice">
      <span>拖动两端竖线调整裁判理由范围，已选 {{ count }} 字</span>
      <div class="row">
        <button class="outline" :disabled="!!drag" @click="jump('start')"
          ><ArrowUpToLine />定位起点</button
        >
        <button class="outline" :disabled="!!drag" @click="jump('end')"
          ><ArrowDownToLine />定位终点</button
        >
        <button class="outline" :disabled="!!drag" @click="preview = { ...w.range }">还原</button>
        <button class="push" :disabled="!!drag" @click="adjust(false)">取消</button>
        <button class="primary" :disabled="!!drag || !w.editable" @click="apply">应用范围</button>
      </div>
    </div>
    <div
      ref="scroll"
      class="paper-scroll"
      @scroll="onScroll"
      @pointerdown.capture="ignoreClick = false"
      @click="clearOnBlank"
    >
      <div class="paper">
        <h1>{{ w.doc!.title }}</h1>
        <div class="surface" :class="{ resizing: drag, invalid, drawing: drawing !== undefined }">
          <div
            id="source"
            class="source-text"
            ref="source"
            :style="{ fontSize: size + 'px' }"
            :class="{
              full,
              adjudicating: w.review,
              adjusting: preview,
              splitting,
              splittable: cut,
              rejected: drawing !== undefined && invalidSelection,
            }"
            @pointerleave="cut = undefined"
            @pointerdown="start"
            ><div
              v-for="section in sections"
              :key="section.start"
              :data-group="section.group"
              :class="{
                'pending-group': section.group,
                'group-focus': section.group && section.group === locating,
                fading: fading && section.group === locating,
              }"
              :title="section.group ? '查看分歧组' : undefined"
              @click.self="click($event, undefined, section.group)"
              ><button
                v-if="section.group && section.number"
                :data-group-number="section.number"
                :aria-label="'查看第 ' + section.number + ' 组'"
                @pointerdown.stop
                @click.stop="emit('group', section.group)"
              ></button
              ><span
                v-for="part in section.parts"
                :key="part.start"
                :data-start="part.runs ? undefined : part.start"
                :data-id="part.item?.id"
                :data-preview="part.first ? part.previewLabel : undefined"
                :style="
                  part.previewLabel
                    ? labelStyles.get(part.previewLabel)
                    : part.item && labelStyles.get(part.item.label)
                "
                :data-number="part.item?.number ? 'P' + part.item.number : part.item?.label"
                :class="{
                  inside: part.active,
                  focused: part.focused,
                  previewed: part.previewLabel,
                  emphasized: part.emphasized,
                  outside: !part.active && !part.runs,
                  selected: !preview && part.item?.id === w.selectedId,
                }"
                @pointermove="aim($event, part.item)"
                @click="click($event, part.item, section.group)"
                >{{ part.text
                }}<span
                  v-for="run in part.runs"
                  :key="run.start"
                  :data-start="run.start"
                  :class="[{ focused: run.focused }, run.active ? 'inside' : 'outside']"
                  >{{ run.text }}</span
                ></span
              ></div
            ></div
          >
          <div
            v-for="(box, index) in frames"
            :key="index"
            class="group-focus frame"
            :class="{ fading, first: index === 0, last: index === frames.length - 1 }"
            :style="{
              top: box.y + 'px',
              left: box.x + 'px',
              width: box.width + 'px',
              height: box.height + 'px',
            }"
          />
          <div
            v-if="cut"
            class="cut"
            :data-split-at="cut.at"
            :style="{ left: cut.left + 'px', top: cut.top + 'px', height: cut.height + 'px' }"
          />
          <div
            v-for="(box, index) in highlights"
            :key="index"
            :class="preview ? 'range-box' : 'ghost'"
            :style="{
              top: box.y + 'px',
              left: box.x + 'px',
              width: box.width + 'px',
              height: box.height + 'px',
            }"
          />
          <div
            v-for="h in handles"
            :key="h.edge"
            :data-edge="h.edge"
            class="edge"
            :style="{ top: h.top + 'px', left: h.left + 'px', height: h.height + 'px' }"
            @pointerdown.stop.prevent="begin($event, h.edge)"
            @pointermove="move"
            @pointerup="release"
            @lostpointercapture="cancel"
            @pointercancel="cancel"
          />
        </div>
      </div>
    </div>
    <span v-if="direction" class="range-direction" :class="direction" role="status">
      {{ direction === 'above' ? '↑ 裁判理由在上方' : '↓ 裁判理由在下方' }}
    </span>
    <span class="word-count"
      ><span v-if="candidates" class="preview-label">预览 {{ candidates.length }} 条原始标注</span
      >{{ full ? chars.length : count }} 字</span
    >
  </section>
</template>

<style scoped>
.source-text > div {
  display: contents;
}
.source-text [data-group-number] {
  display: inline-block;
  box-sizing: border-box;
  min-height: 0;
  border: none;
  min-width: 21px;
  padding: 0 3px;
  margin: 0 4px 0 0;
  border-radius: 50%;
  color: #704200;
  background: #ffdc79;
  font:
    700 13px/21px 'Segoe UI',
    sans-serif;
  vertical-align: 0.16em;
  text-align: center;
  letter-spacing: normal;
  user-select: none;
}
.source-text [data-group-number]::before {
  content: attr(data-group-number);
}
.source-text [data-group-number]:hover {
  color: white;
  background: #874800;
}
.source-text > .pending-group {
  display: inline;
  cursor: pointer;
  padding: calc(0.32em - 2px) calc(0.22em - 2px) calc(0.4em - 2px);
  box-decoration-break: slice;
  background: #fff8d9;
  border: 2px solid transparent;
  border-radius: 6px;
}
.frame {
  position: absolute;
  z-index: -1;
  pointer-events: none;
  border-block: 2px solid transparent;
}
.frame.first {
  border-left: 2px solid transparent;
  border-top-left-radius: 6px;
  border-bottom-left-radius: 6px;
}
.frame.last {
  border-right: 2px solid transparent;
  border-top-right-radius: 6px;
  border-bottom-right-radius: 6px;
}
.surface .group-focus:not(.fading) {
  background-color: var(--group-highlight);
  border-color: var(--group-border);
  transition: none;
}
@media (hover: hover) {
  .source-text > .pending-group:hover {
    background-color: var(--group-highlight);
    border-color: var(--group-border);
    transition: none;
  }
}
@media (prefers-reduced-motion: no-preference) {
  .surface:not(:has(.group-focus)) .pending-group:not(:hover),
  .group-focus.fading {
    transition:
      background-color 0.4s ease-out,
      border-color 0.4s ease-out;
  }
}
#source .focused {
  background: #ffe0a3;
  box-shadow: inset 0 -2px #be7318;
}
.preview-label {
  color: var(--teal);
  margin-right: 16px;
}
#source .emphasized {
  box-shadow: 0 0 0 2px var(--tag);
}
#source .previewed {
  background: var(--tint);
  border-bottom: 2px solid var(--tag);
  padding: 0.12em 0;
  scroll-margin: 2em;
}
#source:where(.adjudicating) :is([data-id], .previewed):where(:not(.focused)) {
  background-color: color-mix(in oklab, var(--tint) 72%, white);
}
#source [data-preview]::before {
  display: inline-block;
  content: attr(data-preview);
  color: white;
  background: var(--tag);
  font:
    600 12px/19px 'Segoe UI',
    sans-serif;
  padding: 0 4px;
  margin: 0 4px;
  border-radius: 4px;
  vertical-align: 0.2em;
}
.reader {
  position: relative;
}
.overflow-note {
  color: #96580b;
  background: #fff3d9;
}
.range-direction {
  position: absolute;
  align-self: center;
  pointer-events: none;
  padding: 5px 12px;
  border-radius: 6px;
  font-size: 13px;
  color: white;
  background: var(--teal);
}
.range-direction.above {
  top: 68px;
}
.range-direction.below {
  bottom: 34px;
}
.surface {
  position: relative;
  isolation: isolate;
  --edge: var(--teal);
  --group-highlight: #ffefac;
  --group-border: #bf7911;
}
.drag-map {
  position: absolute;
  inset: 0 0 auto;
  opacity: 0;
  user-select: none;
  cursor: ew-resize;
}
.notice.row > span {
  flex: 1;
}
.notice .row {
  margin-top: 6px;
  gap: 5px;
  flex-wrap: wrap;
}
.notice .row button {
  padding-inline: 7px;
  min-height: 30px;
}
#source.adjusting {
  user-select: none;
  cursor: default;
}
#source.adjusting span[data-id] {
  cursor: inherit;
}
#source.rejected ::selection {
  background: #ffc6c2;
  color: #8b1f19;
}
#source.splitting {
  user-select: none;
  cursor: not-allowed;
}
#source.splitting span[data-id],
.resizing #source span[data-id] {
  cursor: inherit;
}
#source.splittable span[data-id] {
  cursor:
    url('/scissors.svg') 1 15,
    crosshair;
}
.cut {
  position: absolute;
  pointer-events: none;
  width: 2px;
  margin-left: -1px;
  background: #b13614;
  box-shadow: 0 0 0 1px white;
}
.cut::before,
.cut::after {
  content: '';
  position: absolute;
  left: -4px;
  border: 5px solid transparent;
}
.cut::before {
  bottom: 100%;
  border-top-color: #b13614;
  margin-bottom: -5px;
}
.cut::after {
  top: 100%;
  border-bottom-color: #b13614;
  margin-top: -5px;
}
#source span.selected {
  box-shadow: 0 0 0 2px var(--edge);
}
.resizing #source {
  user-select: none;
  cursor: ew-resize;
}
.resizing.invalid #source {
  cursor: not-allowed;
}
.resizing #source span.selected {
  background: none;
  box-shadow: none;
  border-color: transparent;
}
.surface.invalid {
  --edge: #b33730;
}
.ghost,
.range-box {
  position: absolute;
  pointer-events: none;
  background: color-mix(in srgb, var(--edge) 14%, transparent);
  box-shadow: 0 0 0 2px var(--edge);
  border-radius: 2px;
}
.range-box {
  z-index: -1;
}
.edge {
  position: absolute;
  width: 7px;
  cursor: ew-resize;
  touch-action: none;
  user-select: none;
}
.edge::before {
  content: '';
  position: absolute;
  inset-block: -1px;
  width: 3px;
  border-radius: 2px;
  background: var(--edge);
  pointer-events: none;
}
.edge:hover::before,
.resizing .edge::before {
  width: 5px;
  box-shadow: 0 0 0 1px white;
}
/* 热区向片段内部延展，外侧仍能紧贴边界起笔划选下一段。 */
.edge[data-edge='start'] {
  margin-left: -1px;
}
.edge[data-edge='end'] {
  margin-left: -6px;
}
.edge[data-edge='start']::before {
  left: 0;
}
.edge[data-edge='end']::before {
  right: 0;
}
.resizing .edge,
.drawing .edge {
  pointer-events: none;
}
</style>
