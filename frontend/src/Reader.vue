<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { ArrowDownToLine, ArrowUpToLine, Minus, Plus, ScanLine } from '@lucide/vue'
import type { Item, Span, Workbench } from './core'
import { inside, overlaps } from './core/annotations'
import { covers, envelope, mergeRanges, type Proposal } from './core/adjudication'
import { splitPoint, useEdges, type EdgeTarget } from './useEdges'
import ToolButton from './ToolButton.vue'
import { useLabelStyles } from './labelStyle'

const { w, locked, tool } = defineProps<{
  w: Workbench
  locked: boolean
  tool: 'split' | 'select'
}>()
const emit = defineEmits<{
  select: [id: string | null]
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
const intervals = ref<Span[]>([])
const current = ref(0)
const adding = ref(false)
const focus = ref<Span>()
const pinned = ref<Proposal>()
const hovering = ref<Proposal>()
const proposal = computed(() => hovering.value ?? pinned.value)
const size = ref(19)
const editing = computed(() => !locked && !preview.value && w.review?.rangeConfirmed !== false)
const origin = computed(() => (full.value || w.review ? 0 : w.range.start))
function invalidItem(span: Span, id?: string) {
  return !covers(w.ranges, span) || w.items.some((item) => item.id !== id && overlaps(item, span))
}
const splitting = computed(() => editing.value && tool === 'split')
const cut = ref<ReturnType<typeof splitPoint>>()
watch([splitting, size, () => w.items], () => {
  cut.value = undefined
})
function excludesItem(span: Span) {
  return !w.review && w.items.some((item) => !inside(item, span))
}
const edgeTarget = computed<EdgeTarget | undefined>(() => {
  if (locked || adding.value) return
  if (preview.value)
    return {
      kind: 'range',
      span: preview.value,
      origin: 0,
      invalid: excludesItem,
      commit: (span) => {
        if (w.review || w.checkRange(span)) preview.value = span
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
const coverage = computed(() => {
  if (!preview.value) return w.ranges
  return mergeRanges(
    intervals.value.map((span, index) => (index === current.value ? range.value : span)),
  )
})
const count = computed(() => coverage.value.reduce((sum, span) => sum + span.end - span.start, 0))
type Run = {
  start: number
  active: boolean
  text: string
  focused?: boolean
  group?: string
  proposed?: string
  first?: boolean
}
const disputes = computed(() =>
  w.pending.map(({ id, candidates }) => ({ id, ...envelope(candidates.map(({ item }) => item)) })),
)
const sections = computed(() => {
  const parts: (Run & { item?: Item; runs?: Run[] })[] = []
  const boundaries = coverage.value.flatMap((span) => [span.start, span.end])
  const plan = proposal.value
  const highlighted = plan ? (plan.items.length ? undefined : plan.span) : focus.value
  if (highlighted) boundaries.push(highlighted.start, highlighted.end)
  if (plan) boundaries.push(...plan.items.flatMap(({ start, end }) => [start, end]))
  boundaries.sort((a, b) => a - b)
  const unmarked = preview.value ? [] : disputes.value
  const breakpoints = [...boundaries, ...unmarked.flatMap((span) => [span.start, span.end])].sort(
    (a, b) => a - b,
  )
  function add(from: number, to: number, item?: Item) {
    if (from >= to) return
    const runs: Run[] = []
    let left = from
    const edges = item ? boundaries : breakpoints
    for (const right of [...edges.filter((point) => point > from && point < to), to]) {
      if (left === right) continue
      const span = { start: left, end: right }
      const match = plan?.items.find((entry) => inside(span, entry))
      runs.push({
        start: left,
        active: covers(coverage.value, span),
        focused: highlighted && inside(span, highlighted),
        proposed: match?.labels.at(-1),
        first: match?.start === left,
        group: item ? undefined : unmarked.find((group) => inside(span, group))?.id,
        text: chars.value.slice(left, right).join(''),
      })
      left = right
    }
    // 预览边界穿过命题时只拆分文字样式，编号和选中状态仍归同一片段。
    if (!item) parts.push(...runs)
    else if (runs.length === 1) parts.push({ ...runs[0], item })
    else parts.push({ start: from, active: false, text: '', item, runs })
  }
  let pos = origin.value
  for (const item of w.items) {
    const moving = !preview.value && drag.value?.edge === 'start' && item.id === w.selectedId
    const left =
      moving && target.value && target.value.start >= pos ? target.value.start : item.start
    add(pos, left)
    add(left, item.end, item)
    pos = item.end
  }
  add(pos, full.value || w.review ? chars.value.length : w.range.end)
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
  if (enabled && !preview.value) fullBeforeAdjust = full.value
  focus.value = undefined
  previewPlan(undefined, true)
  adding.value = false
  intervals.value = [...w.ranges]
  current.value = 0
  preview.value = enabled ? intervals.value[0] : undefined
  emit('adjust', enabled)
  show(enabled || fullBeforeAdjust).then(() => {
    if (enabled) jump('start')
  })
}

function switchRange(index: number) {
  intervals.value[current.value] = preview.value!
  current.value = index
  preview.value = intervals.value[index]
  adding.value = false
  nextTick(() => jump('start'))
}

function removeRange() {
  intervals.value.splice(current.value, 1)
  current.value = Math.min(current.value, intervals.value.length - 1)
  preview.value = intervals.value[current.value]
  nextTick(() => jump('start'))
}

function jump(edge: 'start' | 'end') {
  scroll.value?.querySelector('[data-edge=' + edge + ']')?.scrollIntoView({ block: 'center' })
}

function apply() {
  if (w.review) {
    if (w.confirmRange(coverage.value)) adjust(false)
    return
  }
  const { start, end } = preview.value!
  if (w.setRange(start, end)) adjust(false)
}

function locate() {
  if (preview.value) adjust(false)
  focus.value = undefined
  const item = w.items.find((entry) => entry.id === w.selectedId)
  if (item && !covers(w.ranges, item)) show(true)
  nextTick(() => source.value?.querySelector('.selected')?.scrollIntoView({ block: 'nearest' }))
}

function compare(span?: Span) {
  previewPlan(undefined, true)
  focus.value = span
  if (!span) return
  if (!covers(w.ranges, span)) show(true)
  nextTick(() => source.value?.querySelector('.focused')?.scrollIntoView({ block: 'center' }))
}

function previewPlan(plan?: Proposal, pin = false) {
  if (pin) pinned.value = plan
  hovering.value = pin ? undefined : plan
  if (!plan) return
  if (!covers(w.ranges, plan.span)) show(true)
  nextTick(() =>
    source.value?.querySelector('[data-preview],.focused')?.scrollIntoView({ block: 'nearest' }),
  )
}

watch(
  () => w.doc?.id,
  () => {
    readingPosition = 0
    previewPlan(undefined, true)
    focus.value = undefined
    full.value = false
    if (scroll.value) scroll.value.scrollTop = 0
  },
)
defineExpose({ locate, adjust, compare, previewPlan })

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
  ignoreClick = false
  if (
    event.button === 0 &&
    event.isPrimary &&
    (editing.value || adding.value) &&
    !splitting.value
  ) {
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
  if (adding.value && span && !locked) {
    window.getSelection()?.removeAllRanges()
    intervals.value.push(span)
    switchRange(intervals.value.length - 1)
    ignoreClick = true
    return
  }
  if (!span || !editing.value || splitting.value) return
  window.getSelection()?.removeAllRanges()
  ignoreClick = true
  if (w.add(span.start, span.end))
    emit('added', w.items.find((item) => item.start === span.start)!.id)
  else if (full.value && !covers(w.ranges, span)) hintRange()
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
      <button v-if="!locked && !preview" class="outline" :disabled="!!drag" @click="adjust(true)"
        ><ScanLine />调整裁判理由范围</button
      >
    </header>
    <div v-if="w.review && !w.review.rangeConfirmed && !preview" class="notice row">
      <span>各份提交的范围并集共 {{ w.ranges.length }} 段，{{ count }} 字。请先核对裁判理由。</span>
      <button class="primary push" :disabled="locked" @click="w.confirmRange(w.ranges)"
        >确认范围</button
      >
    </div>
    <div v-if="preview" class="notice">
      <span v-if="adding">在全文中划选要补充的区间，重叠或相邻的区间将自动合并。</span>
      <span v-else>拖动两端竖线调整裁判理由范围，已选 {{ count }} 字</span>
      <div v-if="w.review" class="row">
        <select
          aria-label="当前区间"
          :value="current"
          :disabled="!!drag"
          @change="switchRange(Number(($event.target as HTMLSelectElement).value))"
        >
          <option v-for="(_, index) in intervals" :key="index" :value="index"
            >区间 {{ index + 1 }} / {{ intervals.length }}</option
          >
        </select>
        <button class="outline" :disabled="!!drag" @click="adding = !adding">{{
          adding ? '取消新增' : '新增区间'
        }}</button>
        <button :disabled="!!drag || intervals.length < 2 || adding" @click="removeRange"
          >删除区间</button
        >
      </div>
      <div class="row">
        <button class="outline" :disabled="!!drag" @click="jump('start')"
          ><ArrowUpToLine />定位起点</button
        >
        <button class="outline" :disabled="!!drag" @click="jump('end')"
          ><ArrowDownToLine />定位终点</button
        >
        <button
          class="outline"
          :disabled="!!drag"
          @click="w.review ? adjust(true) : (preview = { ...w.range })"
          >还原</button
        >
        <button class="push" :disabled="!!drag" @click="adjust(false)">取消</button>
        <button class="primary" :disabled="!!drag || locked || adding" @click="apply">{{
          w.review ? '确认范围' : '应用范围'
        }}</button>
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
              adjusting: preview && !adding,
              condensed: w.review && !full,
              splitting,
              splittable: cut,
              rejected: drawing !== undefined && invalidSelection && !adding,
            }"
            @pointerleave="cut = undefined"
            @pointerdown="start"
            ><span
              v-for="part in sections"
              :key="part.start"
              :data-start="part.runs ? undefined : part.start"
              :data-id="part.item?.id"
              :data-preview="part.first ? part.proposed : undefined"
              :data-group="part.group"
              :title="part.group && '查看未处理的分歧'"
              :style="
                part.proposed
                  ? labelStyles.get(part.proposed)
                  : part.item && labelStyles.get(part.item.label)
              "
              :data-number="part.item?.number ? 'P' + part.item.number : part.item?.label"
              :class="{
                inside: part.active,
                focused: part.focused,
                proposed: part.proposed,
                masked: proposal && part.item && overlaps(part.item, proposal.span),
                outside: !part.active && !part.runs,
                selected: !preview && part.item?.id === w.selectedId,
              }"
              @pointermove="aim($event, part.item)"
              @click="click($event, part.item, part.group)"
              >{{ part.text
              }}<span
                v-for="run in part.runs"
                :key="run.start"
                :data-start="run.start"
                :data-preview="run.first ? run.proposed : undefined"
                :style="run.proposed && labelStyles.get(run.proposed)"
                :class="[
                  { focused: run.focused, proposed: run.proposed },
                  run.active ? 'inside' : 'outside',
                ]"
                >{{ run.text }}</span
              ></span
            ></div
          >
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
      ><span v-if="proposal" class="preview-label"
        >预览方案 {{ proposal.name }} ·
        {{ proposal.items.length ? proposal.items.length + ' 条' : '本组未标注' }}</span
      >{{ full ? chars.length : count }} 字</span
    >
  </section>
</template>

<style scoped>
#source.condensed .outside {
  display: none;
}
#source [data-group] {
  cursor: pointer;
  background: #fff4dc;
  border-bottom: 2px dashed #c78428;
}
#source .focused {
  background: #ffe0a3;
  box-shadow: inset 0 -2px #be7318;
}
.preview-label {
  color: var(--teal);
  margin-right: 16px;
}
#source .masked {
  background: transparent;
  border-color: transparent;
}
#source .masked::before {
  display: none;
}
#source .proposed {
  background: var(--tint);
  border-bottom: 2px solid var(--tag);
  padding: 0.12em 0;
  scroll-margin: 2em;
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
.notice select {
  min-height: 30px;
  border: 1px solid var(--line);
  color: var(--ink);
  border-radius: 5px;
}
.reader {
  position: relative;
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
}
.drag-map {
  position: absolute;
  inset: 0 0 auto;
  opacity: 0;
  user-select: none;
  cursor: ew-resize;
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
#source.adjusting > span[data-id] {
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
#source.splitting > span[data-id],
.resizing #source > span[data-id] {
  cursor: inherit;
}
#source.splittable > span[data-id] {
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
#source > span.selected {
  box-shadow: 0 0 0 2px var(--edge);
}
.resizing #source {
  user-select: none;
  cursor: ew-resize;
}
.resizing.invalid #source {
  cursor: not-allowed;
}
.resizing #source > span.selected {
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
