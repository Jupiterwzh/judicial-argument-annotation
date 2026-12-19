<script setup lang="ts">
import { computed, ref, shallowRef, useId, useTemplateRef, watch } from 'vue'
import { CircleQuestionMark, Maximize, Minus, Network, Plus, RotateCcw } from '@lucide/vue'
import Modal from '../Modal.vue'
import ToolButton from '../ToolButton.vue'
import type { Segment } from '../core/api'
import { expression, reading, type Ref, type RelationType, type Row } from '../core/relations'
import { descendants } from '../core/arguments'
import { portOffsets } from './geometry'
import type { GraphNode, Point } from './layout'
import { useDiagram } from './useDiagram'
import { useViewport } from './useViewport'

const props = defineProps<{
  propositions: Segment[]
  rows: Row[]
  types: RelationType[]
  selected: Ref | null
  readonly: boolean
  arguments?: (Ref | null)[]
  candidates?: Ref[]
  unordered?: boolean
}>()
const emit = defineEmits<{
  select: [item: Ref, anchor: Point]
  connect: [from: Ref, to: Ref, anchor: Point]
  clear: []
}>()
const legend = { support: '●→', attack: '○→', joint: '─⊕─', match: '⊕→', identity: 'P/P' }
const arrow = useId()
const tooltip = useId()
const drawing = useTemplateRef<HTMLElement>('drawing')
const { diagram, progress, error, retry, pins, reset: rebuild } = useDiagram(() => drawing.value ? {
  aspect: drawing.value.clientWidth / (drawing.value.clientHeight || 1),
  propositions: props.propositions.map(p => p.id),
  rows: props.rows,
  types: props.types.map(({ code, symbol }) => ({ code, symbol })),
} : undefined)
const choices = shallowRef<{ title: string, refs: Ref[], choose: (item: Ref) => void }>()
const ready = computed(() => !error.value && progress.value === 100)
const {
  group, scale, pan, nodes, links, pointer, target, gesture, height,
  fit, zoom, wheel, locate, reset, start, drag, end, cancel,
} = useViewport(diagram, pins, rebuild, pick, () => emit('clear'))
const ports = computed(() => portOffsets(nodes.value, links.value))
const origin = computed(() => {
  const node = gesture.value?.node
  if (node && gesture.value?.mode === 'connect') {
    const offset = ports.value.get(node.id)!
    return { x: node.x + offset.x, y: node.y + offset.y }
  }
})

const descriptions = computed(() => {
  const items = new Map(props.propositions.map(p => [p.id, [p.labels.join(' · '), p.text].join('　')]))
  const names = new Map(props.types.map(t => [t.code, t.name]))
  for (const row of props.rows) items.set(row.id, names.get(row.type) + '　' + expression(row))
  return items
})
const hovered = ref<string | { row: string, above: boolean }>()
const focused = ref<string>()
function hoverLink(row: string, event: PointerEvent) {
  if (!ready.value || gesture.value) return
  const above = event.clientY - drawing.value!.getBoundingClientRect().top > height.value / 2
  const current = hovered.value
  if (typeof current !== 'object' || current.row !== row || current.above !== above) {
    hovered.value = { row, above }
  }
}
const inspecting = computed(() => {
  if (choices.value || !ready.value) return
  const item = hovered.value ?? focused.value
  if (!gesture.value && typeof item === 'object') {
    return { id: undefined, refs: [{ kind: 'R', id: item.row } as Ref], above: item.above }
  }
  const node = gesture.value ? target.value : nodes.value.find(n => n.id === item)
  if (node) return { id: node.id, refs: node.refs, above: node.y * scale.value + pan.value.y > height.value / 2 }
})
const preview = computed(() => inspecting.value?.refs.map(({ id, kind }) => {
  const row = kind === 'R' && props.rows.find(r => r.id === id)
  return { id, detail: row && reading(row, props.rows, props.types) }
}))
const related = computed(() => {
  const roots = inspecting.value?.refs ?? props.arguments ?? [props.selected]
  const ids = new Set(roots.map(item => item?.id))
  const direct = props.rows.filter(row => row.args.some(arg => ids.has(arg.id)))
  return descendants(props.rows, [...roots, ...direct.map((row): Ref => ({ kind: 'R', id: row.id }))])
})
const available = computed(() => new Set(props.candidates?.map(arg => arg.id)))
const marks = computed(() => {
  const labels = new Map<string, string>()
  props.arguments?.forEach((item, index) => {
    if (item) labels.set(item.id, props.unordered ? '成员' : index ? '终点' : '起点')
  })
  const badges = new Map<string, string>()
  for (const node of nodes.value) {
    const roles = new Set(node.refs.map(r => labels.get(r.id)).filter(Boolean))
    if (roles.size) badges.set(node.id, roles.size > 1 ? '起 / 终' : [...roles][0]!)
  }
  if (gesture.value?.mode === 'connect') {
    badges.set(gesture.value.node!.id, '起点')
    if (target.value) badges.set(target.value.id, '终点')
  }
  return badges
})
function describe(item: Ref) {
  return item.id + '  ' + descriptions.value.get(item.id)
}
function choose(node: GraphNode, title: string, action: (item: Ref) => void) {
  if (node.refs.length === 1) action(node.refs[0])
  else choices.value = { title, refs: node.refs, choose: action }
}
function resolve(item: Ref) {
  const current = choices.value
  choices.value = undefined
  current?.choose(item)
}
function pick(node: GraphNode, anchor: Point, other?: GraphNode) {
  if (!other) return choose(node, '选择对象', item => emit('select', item, anchor))
  if (props.readonly) return
  choose(node, '选择起点', from => choose(other, '选择终点', to => emit('connect', from, to, anchor)))
}
function activate(node: GraphNode, event: KeyboardEvent) {
  const box = (event.currentTarget as Element).getBoundingClientRect()
  pick(node, { x: box.x + box.width / 2, y: box.y + box.height / 2 })
}
function focus(node: GraphNode) {
  if (gesture.value) return
  hovered.value = undefined
  focused.value = node.id
  locate(node.id)
}
watch([() => props.selected, ready], ([item, loaded]) => {
  if (item && loaded) locate(item.id)
}, { flush: 'post' })
watch([group, gesture, ready], () => {
  hovered.value = focused.value = undefined
})
watch([ready, () => props.readonly], () => {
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
          <div v-if="!readonly && !candidates">拖动连接点连线</div>
          <div>拖节点移动</div>
          <div>拖空白平移</div>
        </template>
      </ToolButton>
      <span v-if="candidates" class="available">{{ candidates.length ? '点击高亮对象填入参数' : '当前没有可用对象' }}</span>
      <div class="row zoom push">
        <ToolButton class="icon" label="缩小论证图" hint="也可以在图上滚动鼠标滚轮" @click="zoom(0.8)"><Minus /></ToolButton>
        <span>{{ Math.round(scale * 100) }}%</span>
        <ToolButton class="icon" label="放大论证图" hint="也可以在图上滚动鼠标滚轮" @click="zoom(1.25)"><Plus /></ToolButton>
        <ToolButton class="icon" label="适配窗口" hint="完整显示当前图" @click="fit"><Maximize /></ToolButton>
        <ToolButton class="icon" label="恢复自动布局" hint="取消节点位置调整并适配窗口" @click="reset"><RotateCcw /></ToolButton>
      </div>
    </header>
    <div class="drawing" ref="drawing">
      <svg ref="canvas" aria-label="论证图画布" :class="{ dragging: gesture, connecting: gesture?.mode === 'connect' }"
           @wheel.prevent="wheel" @pointerdown.prevent="ready && start($event)" @pointermove="drag" @pointerup="end"
           @lostpointercapture="cancel" @pointercancel="cancel" @keydown.esc="cancel">
        <defs>
          <marker :id="arrow" markerWidth="10" markerHeight="10" markerUnits="userSpaceOnUse"
                  refX="9" refY="5" orient="auto">
            <path d="M0 0 L10 5 L0 10 L2 5 Z" fill="var(--ink)" />
          </marker>
        </defs>
        <g v-if="!error" :transform="`translate(${pan.x} ${pan.y}) scale(${scale})`">
          <g v-for="(link, i) in links" :key="i" :data-link="link.row"
             @pointermove="hoverLink(link.row, $event)" @pointerleave="hovered = undefined">
            <polyline :points="link.points" :class="{ active: related.has(link.row) }"
                      :marker-end="link.arrow ? 'url(#' + arrow + ')' : undefined" />
            <polyline :points="link.points" class="link-hit" vector-effect="non-scaling-stroke" />
          </g>
          <line v-if="origin && pointer" :x1="origin.x" :y1="origin.y"
                :x2="pointer.x" :y2="pointer.y" :marker-end="'url(#' + arrow + ')'" />
          <g v-for="node in nodes" :key="node.id" :data-node="node.id"
             :data-refs="node.refs.map(r => r.id).join(' ')" :transform="`translate(${node.x} ${node.y})`"
             :class="{ active: node.refs.some(r => r.id === selected?.id), target: target?.id === node.id,
                       related: node.refs.some(r => related.has(r.id)), marked: marks.has(node.id),
                       candidate: node.refs.some(r => available.has(r.id)) }"
             role="button" :tabindex="ready ? 0 : -1" :aria-label="node.refs.map(describe).join('，')"
             :aria-describedby="inspecting?.id === node.id ? tooltip : undefined"
             @keydown.enter.prevent="ready && activate(node, $event)" @keydown.space.prevent="ready && activate(node, $event)"
             @pointermove="hovered = node.id" @pointerleave="hovered = undefined"
             @focus="focus(node)" @blur="focused = undefined">
            <template v-if="node.shape === 'box'">
              <rect :x="-node.width / 2" :y="-node.height / 2" :width="node.width" :height="node.height" rx="5" />
              <text text-anchor="middle" dy=".34em">{{ node.label }}</text>
            </template>
            <template v-else>
              <circle class="hit" r="17" />
              <circle :r="node.width / 2" :class="node.shape" />
              <path v-if="node.shape === 'plus'" class="cross" d="M-6 0 H6 M0 -6 V6" />
            </template>
            <g v-if="!readonly" data-port :transform="`translate(${ports.get(node.id)!.x} ${ports.get(node.id)!.y})`">
              <circle class="hit" r="10" />
              <circle r="9" />
              <path d="M-3 3 L3 -3 H-3 M3 -3 V3" />
            </g>
            <g v-if="marks.has(node.id)" class="role" :transform="`translate(${-node.width / 2} ${-node.height / 2 - 10})`">
              <rect x="-16" y="-10" width="40" height="19" rx="4" />
              <text x="4" text-anchor="middle" dy=".34em">{{ marks.get(node.id) }}</text>
            </g>
          </g>
        </g>
      </svg>
      <div v-if="preview" :id="tooltip" class="graph-preview" :class="{ above: inspecting?.above }" role="tooltip">
        <p v-for="{ id, detail } in preview" :key="id">
          <b>{{ id }}</b>{{ descriptions.get(id) }}
          <span v-if="detail">{{ detail }}</span>
        </p>
      </div>
      <div v-if="error" class="empty" role="alert">
        <span>{{ error }}</span>
        <button class="outline" @click="retry++">重新生成</button>
      </div>
      <div v-else-if="!ready && !nodes.length" class="empty" role="status">正在生成论证图 {{ progress }}%</div>
      <div v-else-if="!nodes.length" class="empty">暂无命题</div>
    </div>
    <footer class="legend row" aria-label="图例">
      <span v-for="type in types" :key="type.code" :title="type.description">
        <b>{{ legend[type.symbol] }}</b>{{ type.name }}
      </span>
    </footer>
    <Modal v-if="choices" :title="choices.title" @close="choices = undefined">
      <button v-for="item in choices.refs" :key="item.id" class="modal-choice" @click="resolve(item)">
        <b>{{ item.id }}</b>{{ descriptions.get(item.id) }}
        <span v-if="available.has(item.id)" class="available">可选</span>
      </button>
    </Modal>
  </section>
</template>

<style scoped>
.relation-graph { container-type: inline-size; min-width: 0; min-height: 0 }
.pane-head { gap: 8px; white-space: nowrap; min-height: 48px; flex: none; border-bottom: none }
select { border: 1px solid var(--line); padding: 4px 6px; border-radius: 5px; color: var(--ink); font: inherit; background: white }
.zoom span { min-width: 40px; text-align: center }
.zoom .icon { width: 29px }
.zoom .lucide { width: 17px }
.legend { color: var(--gray); font-size: 13px; flex-wrap: wrap }
.available { margin-left: auto; color: var(--teal); font-size: 13px; font-weight: 600 }
.drawing {
  position: relative;
  flex: 1;
  min-height: 0;
  background: radial-gradient(circle, #dfe7eb 1px, transparent 1px) center / 20px 20px #f9fbfc;
  border-block: 1px solid var(--line);
  overflow: hidden;
}
.drawing svg { position: absolute; inset: 0; width: 100%; height: 100%; cursor: grab; touch-action: none; user-select: none }
.drawing .empty { position: relative }
svg.dragging { cursor: grabbing }
svg.connecting, [data-port] { cursor: crosshair }
[data-node] { stroke: #52697d; color: var(--ink); fill: white; stroke-width: 1.6 }
polyline { stroke: #52697d; stroke-width: 1.8; fill: none; stroke-linejoin: round }
.link-hit { stroke: transparent; stroke-width: 10 }
text { fill: currentColor; stroke: none; font: 600 16px "Segoe UI", sans-serif }
.solid { fill: currentColor }
.hit { stroke: none; fill: transparent }
.cross { stroke: currentColor; stroke-width: 2 }
.related { stroke: var(--teal); color: var(--teal) }
.candidate { stroke: var(--teal); color: var(--teal); stroke-width: 2; cursor: pointer }
.candidate > rect, .candidate .hit { fill: #c9f1e9 }
[data-node]:hover, [data-node]:focus-visible, .active, .target, .marked {
  color: var(--teal); stroke: var(--teal); stroke-width: 2.6;
}
[data-node]:is(:hover, :focus-visible, .active, .target) > rect { fill: var(--soft) }
[data-node]:is(:hover, :focus-visible, .active, .target) > .hit { fill: #53bcaa4a }
[data-node].marked > rect, [data-node].marked > .hit { fill: var(--tint); stroke: var(--tag) }
.role { pointer-events: none; fill: var(--tag); stroke: none }
.role text { fill: white; font-size: 12px }
[data-port] { fill: var(--teal); stroke: white; stroke-width: 1.6 }
[data-port] path { fill: none; stroke-linecap: round; stroke-linejoin: round }
[data-port]:hover { fill: var(--ink) }
@media (hover: hover) and (pointer: fine) {
  [data-node]:not(:hover, :focus-visible, .active, .marked) [data-port] { opacity: 0 }
}
line { stroke: var(--teal); stroke-width: 2; stroke-dasharray: 6 4; pointer-events: none }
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
.graph-preview.above { top: 10px; bottom: auto }
.graph-preview b { color: var(--teal); margin-right: 8px }
.graph-preview span { display: block; font-size: 13px; color: var(--gray) }
.graph-preview p + p { margin-top: 4px }
.legend { justify-content: center; gap: 2px 16px; padding: 9px 8px }
.legend span { display: flex; align-items: center; gap: 4px }
.legend b { color: var(--ink); font-weight: 600 }
@container (max-width: 580px) {
  .pane-head { position: relative }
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
  .pane-head { padding: 0 8px; gap: 4px; flex-wrap: wrap }
  .zoom { gap: 3px }
  .legend { gap: 2px 9px; font-size: 12px }
}
@container (max-width: 375px) {
  .pane-head > .lucide { display: none }
  .pane-head .icon { width: 24px }
  .legend { gap: 2px 6px }
}
</style>
