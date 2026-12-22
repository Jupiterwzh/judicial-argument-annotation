<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, shallowRef, useId, useTemplateRef, watch } from 'vue'
import { CircleQuestionMark, Maximize, Minus, Network, Plus, RotateCcw } from '@lucide/vue'
import ToolButton from '../ToolButton.vue'
import type { Item } from '../core/annotations'
import { expression, reading, type Ref, type RelationType, type Row } from '../core/relations'
import { descendants, type EndpointOptions } from '../core/arguments'
import type { GraphTarget } from './geometry'
import type { Point } from './layout'
import { previewLayout } from './placement'
import { iconSize, legend } from './projection'
import { useDiagram } from './useDiagram'
import { useViewport } from './useViewport'

const props = defineProps<{
  propositions: Item[]
  rows: Row[]
  draft?: { id: string; rows: Row[] }
  types: RelationType[]
  selected: Ref | null
  selection: Ref[]
  quick: boolean
  hand: boolean
  readonly: boolean
  ports: (groups: Ref[][]) => Set<string>
  canConnect: (from: Ref[], to: Ref[]) => boolean
  arguments?: (Ref | null)[]
  candidates?: Ref[]
  unordered?: boolean
}>()
const emit = defineEmits<{
  select: [item: Ref, anchor: Point, shift: boolean]
  connect: [from: Ref, to: Ref, anchor: Point, options?: EndpointOptions]
  clear: []
  panOverride: [active: boolean]
  selectMany: [items: Ref[]]
}>()
const arrow = useId()
const tooltip = useId()
const drawing = useTemplateRef<HTMLElement>('drawing')
const legends = computed(() => props.types.map((type) => ({ type, mark: legend(type) })))
const {
  diagram,
  progress,
  error,
  retry,
  pins,
  reset: rebuild,
} = useDiagram(() =>
  drawing.value
    ? {
        aspect: drawing.value.clientWidth / (drawing.value.clientHeight || 1),
        propositions: props.propositions.map((p) => p.id),
        rows: props.rows,
        types: props.types.map(({ code, symbol, iconSvg }) => ({ code, symbol, iconSvg })),
      }
    : undefined,
)
const choices = shallowRef<{ refs: Ref[]; anchor: Point; shift: boolean }>()
const menu = useTemplateRef<HTMLElement>('menu')
const ready = computed(() => !error.value && progress.value === 100)
const {
  group,
  scale,
  pan,
  shapes,
  links,
  pointer,
  target,
  gesture,
  height,
  endpoints,
  dropTargets,
  panning,
  marquee,
  fit,
  zoom,
  wheel,
  locate,
  reset,
  start,
  drag,
  end,
  cancel,
} = useViewport(
  diagram,
  pins,
  rebuild,
  pick,
  () => emit('clear'),
  (a, b) => props.canConnect(a.refs, b.refs),
  props,
  commitSelection,
  () => {
    if (!props.draft || !ready.value || !diagram.value.nodes.length) return
    return previewLayout(
      {
        propositions: props.propositions.map((p) => p.id),
        rows: props.draft.rows,
        types: props.types,
      },
      { diagram: diagram.value, pins: pins.value },
    )
  },
)

// 框内或刚拖动的节点已在当前视口，不能因最后一项靠近边缘而自动平移。
let keepView = false
function commitSelection(items: Ref[]) {
  keepView = true
  emit('selectMany', items)
  nextTick(() => {
    keepView = false
  })
}
watch(
  () => panning.value && !props.hand,
  (active) => emit('panOverride', active),
)
onBeforeUnmount(() => emit('panOverride', false))
const ports = computed(() => {
  if (props.readonly || panning.value || !ready.value) return new Set<string>()
  return props.ports(endpoints.value)
})
const selectedIds = computed(() => {
  const preview =
    marquee.value?.selection ?? (pointer.value ? gesture.value?.replacement : undefined)
  return new Set((preview ?? props.selection).map((item) => item.id))
})
const origin = computed(() => {
  const source = gesture.value?.source
  if (source && gesture.value?.mode === 'connect') {
    return { x: source.node.x + source.x + source.port.x, y: source.node.y + source.port.y }
  }
  return undefined
})

const renderedRows = computed(() => props.draft?.rows ?? props.rows)
const descriptions = computed(() => {
  const items = new Map(props.propositions.map((p) => [p.id, [p.label, p.text].join('　')]))
  const names = new Map(props.types.map((t) => [t.code, t.name]))
  for (const row of renderedRows.value)
    items.set(row.id, names.get(row.type) + '　' + expression(row))
  return items
})
const hovered = shallowRef<GraphTarget | { row: string; above: boolean }>()
const focused = shallowRef<GraphTarget>()
function hoverLink(row: string, event: PointerEvent) {
  if (!ready.value || gesture.value) return
  const above = event.clientY - drawing.value!.getBoundingClientRect().top > height.value / 2
  const current = hovered.value
  if (!current || !('row' in current) || current.row !== row || current.above !== above) {
    hovered.value = { row, above }
  }
}
const inspecting = computed(() => {
  if (choices.value || panning.value || !ready.value) return
  const item = gesture.value
    ? (target.value ?? (gesture.value.mode === 'connect' ? gesture.value.source : undefined))
    : (hovered.value ?? focused.value)
  if (!item) return
  if ('row' in item) {
    if (props.candidates && !available.value.has(item.row)) return
    return { id: undefined, refs: [{ kind: 'R', id: item.row } as Ref], above: item.above }
  }
  const refs = item.refs.filter(canPick)
  if (!refs.length) return
  return { id: item.id, refs, above: item.node.y * scale.value + pan.value.y > height.value / 2 }
})
const preview = computed(() =>
  inspecting.value?.refs.map(({ id, kind }) => {
    const row = kind === 'R' && renderedRows.value.find((r) => r.id === id)
    return { id, detail: row && reading(row, renderedRows.value, props.types) }
  }),
)
const related = computed(() => {
  if (marquee.value || dropTargets.value || (props.candidates && !inspecting.value))
    return new Set<string>()
  const roots = inspecting.value?.refs ?? props.arguments ?? props.selection
  const ids = new Set(roots.map((item) => item?.id))
  const direct = renderedRows.value.filter((row) => row.args.some((arg) => ids.has(arg.id)))
  const all = descendants(renderedRows.value, [
    ...roots,
    ...direct.map((row): Ref => ({ kind: 'R', id: row.id })),
  ])
  return props.candidates ? new Set([...all].filter((id) => available.value.has(id))) : all
})
const available = computed(() => new Set(props.candidates?.map((arg) => arg.id)))
function canPick(r: Ref) {
  return r.id !== props.draft?.id && (!props.candidates || available.value.has(r.id))
}
function selectable(part: GraphTarget) {
  return part.refs.some(canPick)
}
const marks = computed(() => {
  const labels = new Map<string, string>()
  if (props.quick)
    props.selection.forEach((item, i) => labels.set(item.id, i ? '第' + (i + 1) + '项' : '起点'))
  props.arguments?.forEach((item, index) => {
    if (item) labels.set(item.id, props.unordered ? '成员' : index ? '终点' : '起点')
  })
  for (const { node } of shapes.value) {
    if (node.shape === 'box' || node.refs.length === 1) continue
    const roles = new Set(node.refs.map((r) => labels.get(r.id)).filter(Boolean))
    if (roles.size) labels.set(node.id, roles.size > 1 ? '起 / 终' : [...roles][0]!)
  }
  if (gesture.value?.mode === 'connect') {
    labels.set(gesture.value.source!.id, '起点')
    if (target.value) labels.set(target.value.id, '终点')
  }
  return labels
})
function describe(item: Ref) {
  return item.id + '  ' + descriptions.value.get(item.id)
}
function resolve(item: Ref) {
  const { anchor, shift } = choices.value!
  choices.value = undefined
  emit('select', item, anchor, shift)
}
function pick(source: GraphTarget, anchor: Point, other?: GraphTarget, shift = false) {
  if (other) {
    if (props.readonly) return
    const from = source.refs.length > 1 ? source.refs : undefined
    const to = other.refs.length > 1 ? other.refs : undefined
    return emit(
      'connect',
      source.refs[0],
      other.refs[0],
      anchor,
      from || to ? { from, to } : undefined,
    )
  }
  const refs = source.refs.filter(canPick)
  if (refs.length === 1) return emit('select', refs[0], anchor, shift)
  if (!refs.length) return
  choices.value = { refs, anchor, shift }
  // 原生 popover 在 pointerup 后判断是否点在外部，等发起点选的手势结束再展示。
  requestAnimationFrame(showChoices)
}
function showChoices() {
  const box = menu.value
  if (!box || !choices.value) return
  const { anchor } = choices.value
  box.showPopover()
  const y =
    anchor.y + 12 + box.offsetHeight < window.innerHeight
      ? anchor.y + 12
      : anchor.y - 12 - box.offsetHeight
  box.style.left =
    Math.max(8, Math.min(anchor.x - 16, window.innerWidth - box.offsetWidth - 8)) + 'px'
  box.style.top = Math.max(8, y) + 'px'
  box.querySelector('button')?.focus({ preventScroll: true })
}
function activate(part: GraphTarget, event: KeyboardEvent) {
  if (gesture.value) return
  const box = (event.currentTarget as Element).getBoundingClientRect()
  pick(part, { x: box.x + box.width / 2, y: box.y + box.height / 2 }, undefined, event.shiftKey)
}
function focus(part: GraphTarget) {
  if (gesture.value) return
  hovered.value = undefined
  focused.value = part
  locate(part.id)
}
watch(
  [() => props.selected, ready],
  ([item, loaded]) => {
    if (item && loaded && !keepView) locate(item.id)
  },
  { flush: 'post' },
)
watch([group, gesture, ready, () => props.draft], () => {
  hovered.value = focused.value = undefined
})
watch([ready, () => props.readonly, () => props.hand, () => props.quick], () => {
  choices.value = undefined
  cancel()
})
</script>

<template>
  <section class="panel relation-graph" aria-label="论证图">
    <header class="pane-head row">
      <Network /><h2>论证图</h2>
      <select v-model="group" aria-label="切换论证图" :disabled="!ready" @change="fit">
        <option :value="-1">全图</option>
        <option v-for="(_, i) in diagram.groups" :key="i" :value="i">图 {{ i + 1 }}</option>
      </select>
      <ToolButton class="icon" label="论证图操作提示" explain-on-click>
        <CircleQuestionMark />
        <template #hint>
          <div class="graph-hints">
            <template v-if="hand">
              <div><b>平移</b>&#x3000;按住左键拖动整张图。</div>
              <div>点“选择”（V）继续选取对象。</div>
            </template>
            <template v-else>
              <div v-if="props.arguments"
                ><b>换参数</b>&#x3000;点浮窗中的参数，再点图中可选的对象。</div
              >
              <div v-else-if="quick"><b>快速新建</b>&#x3000;按顺序点选，再点移除。</div>
              <div v-else><b>框选</b>&#x3000;从空白处拖动。按住 Shift 可追加选择。</div>
              <div v-if="ports.size"
                ><b>连线</b>&#x3000;从连接点拖到目标。同框时，对准具体编号。</div
              >
              <div><b>移动节点</b>&#x3000;多选后，拖动任一已选节点即可整体移动。</div>
              <div><b>平移</b>&#x3000;右键拖动，或按住空格再用左键拖动。</div>
            </template>
            <div><b>缩放</b>&#x3000;用鼠标滚轮。看不全时点“适配窗口”。</div>
          </div>
        </template>
      </ToolButton>
      <span v-if="!quick && candidates?.length" class="available">点击可选对象填入参数</span>
      <div class="row zoom push">
        <ToolButton
          class="icon"
          label="缩小论证图"
          hint="也可以在图上滚动鼠标滚轮"
          @click="zoom(0.8)"
          ><Minus
        /></ToolButton>
        <span>{{ Math.round(scale * 100) }}%</span>
        <ToolButton
          class="icon"
          label="放大论证图"
          hint="也可以在图上滚动鼠标滚轮"
          @click="zoom(1.25)"
          ><Plus
        /></ToolButton>
        <ToolButton class="icon" label="适配窗口" hint="完整显示当前图" @click="fit"
          ><Maximize
        /></ToolButton>
        <ToolButton
          class="icon"
          label="恢复自动布局"
          hint="取消节点位置调整并适配窗口"
          @click="reset"
          ><RotateCcw
        /></ToolButton>
      </div>
    </header>
    <div class="drawing" ref="drawing">
      <svg
        ref="canvas"
        aria-label="论证图画布"
        :class="{
          dragging: !!pointer,
          boxing: gesture?.mode === 'marquee',
          panning,
          quick,
          guiding: !!candidates,
          connecting: gesture?.mode === 'connect',
        }"
        @contextmenu.prevent
        @wheel.prevent="wheel"
        @pointerdown.prevent="ready && start($event)"
        @pointermove="drag"
        @pointerup="end"
        @lostpointercapture="cancel"
        @pointercancel="cancel"
        @keydown.esc="cancel"
      >
        <defs>
          <marker
            :id="arrow"
            markerWidth="10"
            markerHeight="10"
            markerUnits="userSpaceOnUse"
            refX="9"
            refY="5"
            orient="auto"
          >
            <path d="M0 0 L10 5 L0 10 L2 5 Z" fill="var(--ink)" />
          </marker>
        </defs>
        <g v-if="!error" :transform="`translate(${pan.x} ${pan.y}) scale(${scale})`">
          <g
            v-for="(link, i) in links"
            :key="i"
            :data-link="link.row"
            :data-preview="link.row === draft?.id || undefined"
            @pointermove="hoverLink(link.row, $event)"
            @pointerleave="hovered = undefined"
          >
            <polyline
              :points="link.points"
              :class="{ active: link.row !== draft?.id && related.has(link.row) }"
              :marker-end="link.arrow ? 'url(#' + arrow + ')' : undefined"
            />
            <polyline :points="link.points" class="link-hit" vector-effect="non-scaling-stroke" />
          </g>
          <line
            v-if="origin && pointer"
            :x1="origin.x"
            :y1="origin.y"
            :x2="pointer.x"
            :y2="pointer.y"
            :marker-end="'url(#' + arrow + ')'"
          />
          <g
            v-for="{ node, parts } in shapes"
            :key="node.id"
            :data-node="node.id"
            :data-preview="node.refs.some((r) => r.id === draft?.id) || undefined"
            :data-refs="node.refs.map((r) => r.id).join(' ')"
            :transform="`translate(${node.x} ${node.y})`"
            :class="{
              active: !dropTargets && node.refs.some((r) => selectedIds.has(r.id)),
              merged: parts.length > 1,
              related: node.refs.some((r) => related.has(r.id)),
              inert: node.refs.length === 1 && node.id === draft?.id,
            }"
          >
            <rect
              v-if="parts.length > 1"
              class="frame"
              :x="-node.width / 2"
              :y="-node.height / 2"
              :width="node.width"
              :height="node.height"
              rx="5"
            />
            <g
              v-for="(part, index) in parts"
              :key="part.id"
              :data-ref="part.id"
              :transform="`translate(${part.x} 0)`"
              :class="{
                active: !dropTargets && part.refs.some((r) => selectedIds.has(r.id)),
                target: target === part,
                marked: marks.has(part.id) && target !== part,
                candidate: dropTargets ? dropTargets.has(part) : candidates && selectable(part),
              }"
              :role="selectable(part) ? 'button' : undefined"
              :tabindex="ready && selectable(part) ? 0 : -1"
              :aria-label="
                part.refs
                  .filter((r) => r.id !== draft?.id)
                  .map(describe)
                  .join('，')
              "
              :aria-hidden="part.refs.every((r) => r.id === draft?.id) || undefined"
              :aria-describedby="inspecting?.id === part.id ? tooltip : undefined"
              @keydown.enter.prevent="ready && activate(part, $event)"
              @keydown.space.prevent="ready && activate(part, $event)"
              @pointermove="hovered = part"
              @pointerleave="hovered = undefined"
              @focus="focus(part)"
              @blur="focused = undefined"
            >
              <template v-if="node.shape === 'box'">
                <rect
                  :class="parts.length > 1 ? 'hit' : 'face'"
                  :x="-part.width / 2"
                  :y="-node.height / 2"
                  :width="part.width"
                  :height="node.height"
                  :rx="parts.length > 1 ? 0 : 5"
                />
                <rect
                  v-if="parts.length > 1"
                  class="face"
                  :x="-part.width / 2 + 6"
                  :y="-node.height / 2 + 4"
                  :width="part.width - 12"
                  :height="node.height - 8"
                  rx="4"
                />
                <text
                  v-if="index"
                  class="slash"
                  :x="-part.width / 2"
                  text-anchor="middle"
                  dy=".34em"
                >
                  /
                </text>
                <text text-anchor="middle" dy=".34em">{{ part.id }}</text>
              </template>
              <template v-else-if="node.shape === 'tag'">
                <rect
                  class="face tag"
                  :x="-node.width / 2"
                  :y="-node.height / 2"
                  :width="node.width"
                  :height="node.height"
                  rx="8"
                />
                <text class="code" text-anchor="middle" dy=".34em">{{ node.label }}</text>
              </template>
              <template v-else>
                <circle class="hit" r="17" />
                <image
                  v-if="node.iconUrl"
                  :href="node.iconUrl"
                  :x="-node.width / 2"
                  :y="-node.height / 2"
                  :width="node.width"
                  :height="node.height"
                  pointer-events="none"
                />
                <circle v-else :r="node.width / 2" :class="node.shape" />
                <path v-if="node.shape === 'plus'" class="cross" d="M-6 0 H6 M0 -6 V6" />
              </template>
              <g
                v-if="part.refs.some((r) => ports.has(r.id))"
                data-port
                :transform="`translate(${part.port.x} ${part.port.y})`"
              >
                <circle class="hit" r="10" />
                <circle r="9" />
                <path d="M-3 3 L3 -3 H-3 M3 -3 V3" />
              </g>
              <g
                v-if="marks.has(part.id)"
                class="role"
                :transform="`translate(${parts.length > 1 ? 0 : 4 - node.width / 2} ${-node.height / 2 - 10})`"
              >
                <rect x="-20" y="-10" width="40" height="19" rx="4" />
                <text text-anchor="middle" dy=".34em">{{ marks.get(part.id) }}</text>
              </g>
            </g>
          </g>
          <rect
            v-if="marquee"
            class="marquee"
            :x="marquee.x"
            :y="marquee.y"
            :width="marquee.width"
            :height="marquee.height"
            vector-effect="non-scaling-stroke"
          />
        </g>
      </svg>
      <slot />
      <div
        v-if="preview"
        :id="tooltip"
        class="graph-preview"
        :class="{ above: inspecting?.above }"
        role="tooltip"
      >
        <p v-for="{ id, detail } in preview" :key="id">
          <b>{{ id }}</b>{{ descriptions.get(id) }}
          <span v-if="detail">{{ detail }}</span>
        </p>
      </div>
      <div v-if="error" class="empty" role="alert">
        <span>{{ error }}</span>
        <button class="outline" @click="retry++">重新生成</button>
      </div>
      <div v-else-if="!ready && !shapes.length" class="empty" role="status"
        >正在生成论证图 {{ progress }}%</div
      >
      <div v-else-if="!shapes.length" class="empty">暂无命题</div>
    </div>
    <footer class="legend row" aria-label="图例">
      <span v-for="{ type, mark } in legends" :key="type.code" :title="type.description">
        <b v-if="typeof mark === 'string'">{{ mark }}</b>
        <b v-else
          >{{ mark.before }}<img :src="mark.src" :width="iconSize" :height="iconSize" alt="" />{{
            mark.after
          }}</b
        >
        {{ type.name }}
      </span>
    </footer>
    <div
      v-if="choices"
      ref="menu"
      popover="auto"
      class="relation-choices"
      role="group"
      aria-label="选择关系"
      @beforetoggle="$event.newState === 'closed' && (choices = undefined)"
      @keydown.esc.stop
    >
      <button v-for="item in choices.refs" :key="item.id" @click="resolve(item)">
        <b>{{ item.id }}</b>{{ descriptions.get(item.id) }}
      </button>
    </div>
  </section>
</template>

<style scoped>
.graph-hints {
  display: grid;
  gap: 4px;
}
.graph-hints b {
  color: white;
  font-weight: 600;
}
.relation-graph {
  container-type: inline-size;
  min-width: 0;
  min-height: 0;
}
.pane-head {
  gap: 8px;
  white-space: nowrap;
  min-height: 48px;
  flex: none;
  border-bottom: none;
}
select {
  border: 1px solid var(--line);
  padding: 4px 6px;
  border-radius: 5px;
  color: var(--ink);
  font: inherit;
  background: white;
}
.zoom span {
  min-width: 40px;
  text-align: center;
}
.zoom .icon {
  width: 29px;
}
.zoom .lucide {
  width: 17px;
}
.legend {
  color: var(--gray);
  font-size: 13px;
  flex-wrap: wrap;
}
.available {
  margin-left: auto;
  color: var(--teal);
  font-size: 13px;
  font-weight: 600;
}
.drawing {
  position: relative;
  flex: 1;
  min-height: 0;
  background: radial-gradient(circle, #dfe7eb 1px, transparent 1px) center / 20px 20px #f9fbfc;
  border-block: 1px solid var(--line);
  overflow: hidden;
}
.drawing svg {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  cursor: default;
  touch-action: none;
  user-select: none;
}
.drawing .empty {
  position: relative;
}
[data-ref][role] {
  cursor: pointer;
}
svg.panning,
svg.panning [data-ref] {
  cursor: grab;
}
svg.dragging,
svg.dragging [data-ref] {
  cursor: grabbing;
}
.marquee {
  stroke: var(--teal);
  fill: var(--teal);
  fill-opacity: 0.12;
  stroke-width: 1.5;
  pointer-events: none;
}
svg.boxing,
svg.boxing [data-ref] {
  cursor: crosshair;
}
svg.connecting,
[data-port] {
  cursor: crosshair;
}
[data-node] {
  stroke: #52697d;
  color: var(--ink);
  fill: white;
  stroke-width: 1.6;
}
polyline {
  stroke: #52697d;
  stroke-width: 1.8;
  fill: none;
  stroke-linejoin: round;
}
.code {
  font-size: 13px;
}
[data-preview][data-link],
[data-node].inert {
  pointer-events: none;
  opacity: 0.65;
}
[data-preview] > polyline,
[data-preview] > .frame,
[data-preview] .tag,
[data-preview] circle:not(.hit) {
  stroke-dasharray: 5 3;
}
[data-preview] > .frame {
  opacity: 0.7;
}
.link-hit {
  stroke: transparent;
  stroke-width: 10;
}
text {
  fill: currentColor;
  stroke: none;
  font:
    600 16px 'Segoe UI',
    sans-serif;
}
.solid {
  fill: currentColor;
}
.hit {
  stroke: none;
  fill: transparent;
}
.cross {
  stroke: currentColor;
  stroke-width: 2;
}
.related {
  stroke: var(--teal);
  color: var(--teal);
}
.candidate {
  cursor: pointer;
}
svg:not(.connecting, .panning) [data-ref][role]:hover,
[data-ref]:focus-visible,
.active,
.target,
.marked {
  color: var(--teal);
  stroke: var(--teal);
  stroke-width: 2.6;
}
svg:not(.connecting, .panning) [data-ref][role]:hover > .face,
[data-ref]:is(:focus-visible, .active, .target) > .face {
  fill: var(--soft);
}
svg:not(.connecting, .panning) [data-ref][role]:hover > circle.hit,
[data-ref]:is(:focus-visible, .active, .target) > circle.hit {
  fill: #53bcaa4a;
}
[data-ref].marked > .face,
[data-ref].marked > circle.hit {
  fill: var(--tint);
  stroke: var(--tag);
}
.frame,
.slash {
  pointer-events: none;
}
.slash {
  fill: #52697d;
}
.merged [data-ref] {
  color: var(--ink);
}
.merged [data-ref]:not(.active) > .face {
  stroke-width: 1.6;
}
.merged [data-ref]:not([role]:hover, :focus-visible, .active, .marked, .target) .face {
  stroke: none;
}
svg:not(.connecting, .panning) .merged [data-ref][role]:hover,
.merged [data-ref]:is(:focus-visible, .active, .target) {
  color: var(--teal);
}
.merged [data-ref].marked {
  color: var(--tag);
}
.role {
  pointer-events: none;
  fill: var(--tag);
  stroke: none;
}
.role text {
  fill: white;
  font-size: 12px;
}
[data-port] {
  fill: var(--teal);
  stroke: white;
  stroke-width: 1.6;
}
[data-port] path {
  fill: none;
  stroke-linecap: round;
  stroke-linejoin: round;
}
[data-port]:hover {
  fill: var(--ink);
}
.guiding [data-ref]:not(.candidate, .marked, .active) {
  opacity: 0.32;
}
.connecting [data-link],
.connecting [data-ref]:not(.candidate, .marked),
.connecting .frame {
  opacity: 0.32;
  pointer-events: none;
}
.connecting [data-ref]:is(:not(.marked), .target) [data-port] {
  opacity: 0;
  pointer-events: none;
}
@media (hover: hover) and (pointer: fine) {
  [data-node]:not(:hover, :focus-within, .active) [data-ref]:not(.marked) [data-port] {
    opacity: 0;
  }
}
line {
  stroke: var(--teal);
  stroke-width: 2;
  stroke-dasharray: 6 4;
  pointer-events: none;
}
.graph-preview {
  position: absolute;
  inset: auto 10px 10px;
  max-height: 36%;
  width: fit-content;
  max-width: min(440px, 100% - 20px);
  padding: 8px 12px;
  border: 1px solid var(--line);
  border-left: 3px solid var(--teal);
  border-radius: 5px;
  background: white;
  box-shadow: 0 3px 12px #172f4414;
  overflow: hidden;
  overflow-wrap: anywhere;
  pointer-events: none;
}
.graph-preview.above {
  top: 10px;
  bottom: auto;
}
.graph-preview b {
  color: var(--teal);
  margin-right: 8px;
}
.graph-preview span {
  display: block;
  font-size: 13px;
  color: var(--gray);
}
.graph-preview p + p {
  margin-top: 4px;
}
.relation-choices {
  margin: 0;
  padding: 4px;
  max-width: min(320px, 100vw - 16px);
  max-height: 45vh;
  color: var(--ink);
  border: 1px solid var(--line);
  border-radius: 7px;
  box-shadow: 0 4px 16px #172f4424;
}
.relation-choices button {
  width: 100%;
  justify-content: start;
  text-align: left;
  white-space: normal;
  overflow-wrap: anywhere;
}
.relation-choices b {
  color: var(--teal);
  flex: none;
}
.legend {
  justify-content: center;
  gap: 2px 16px;
  padding: 9px 8px;
  max-height: 24%;
  overflow: auto;
  overflow-wrap: anywhere;
}
.legend span {
  display: flex;
  align-items: center;
  gap: 4px;
}
.legend b {
  display: inline-flex;
  align-items: center;
  color: var(--ink);
  font-weight: 600;
}
@container (max-width: 580px) {
  .pane-head {
    position: relative;
  }
  .available {
    position: absolute;
    top: 100%;
    left: 50%;
    transform: translateX(-50%);
    z-index: 1;
    padding: 2px 8px;
    background: var(--soft);
    border-radius: 0 0 5px 5px;
    pointer-events: none;
  }
}
@container (max-width: 470px) {
  .pane-head {
    padding: 0 8px;
    gap: 4px;
    flex-wrap: wrap;
  }
  .zoom {
    gap: 3px;
  }
  .legend {
    gap: 2px 9px;
    font-size: 12px;
  }
}
@container (max-width: 375px) {
  .pane-head > .lucide {
    display: none;
  }
  .pane-head .icon {
    width: 24px;
  }
  .legend {
    gap: 2px 6px;
  }
}
</style>
