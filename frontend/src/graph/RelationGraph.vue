<script setup lang="ts">
import { computed, ref, shallowRef, useId, watch } from 'vue'
import { ArrowUpRight, Maximize, Minus, Move, Network, Plus, RotateCcw } from '@lucide/vue'
import Modal from '../Modal.vue'
import ToolButton from '../ToolButton.vue'
import type { Segment } from '../core/api'
import { expression, type Ref, type RelationType, type Row } from '../core/relations'
import type { GraphNode } from './layout'
import { useDiagram } from './useDiagram'
import { useViewport } from './useViewport'

const props = defineProps<{
  propositions: Segment[]
  rows: Row[]
  types: RelationType[]
  selected: Ref | null
  readonly: boolean
}>()
const emit = defineEmits<{ select: [item: Ref], connect: [from: Ref, to: Ref] }>()
const legend = { support: '●→', attack: '○→', joint: '─⊕─', match: '⊕→', identity: 'P/P' }
const arrow = useId()
const connecting = ref(true)
const { diagram, progress, error, retry } = useDiagram(() => ({
  propositions: props.propositions.map(p => p.id),
  rows: props.rows,
  types: props.types.map(({ code, symbol }) => ({ code, symbol })),
}))
const choices = shallowRef<{ title: string, refs: Ref[], choose: (item: Ref) => void }>()
const ready = computed(() => !error.value && progress.value === 100)
const {
  group, scale, pan, nodes, links, pointer, target, gesture,
  fit, zoom, wheel, locate, reset, start, drag, end, cancel,
} = useViewport(diagram, () => connecting.value && !props.readonly, pick)

const descriptions = computed(() => {
  const items = new Map(props.propositions.map(p => [p.id, p.text]))
  for (const row of props.rows) items.set(row.id, expression(row))
  return items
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
function pick(node: GraphNode, other?: GraphNode) {
  if (!other) return choose(node, '选择要定位的对象', item => emit('select', item))
  if (props.readonly) return
  choose(node, '选择起点', from => choose(other, '选择终点', to => emit('connect', from, to)))
}
watch([() => props.selected, diagram], ([item]) => {
  if (item) locate(item.id)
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
      <div class="row zoom push">
        <ToolButton class="icon" label="缩小论证图" hint="也可以在图上滚动鼠标滚轮" @click="zoom(0.8)"><Minus /></ToolButton>
        <span>{{ Math.round(scale * 100) }}%</span>
        <ToolButton class="icon" label="放大论证图" hint="也可以在图上滚动鼠标滚轮" @click="zoom(1.25)"><Plus /></ToolButton>
        <ToolButton class="icon" label="适配窗口" hint="完整显示当前图" @click="fit"><Maximize /></ToolButton>
        <ToolButton class="icon" label="恢复自动布局" hint="取消节点位置调整并适配窗口" @click="reset"><RotateCcw /></ToolButton>
      </div>
    </header>
    <div class="modes row">
      <template v-if="!readonly">
        <button :aria-pressed="connecting" @click="connecting = true"><ArrowUpRight />连线</button>
        <button :aria-pressed="!connecting" @click="connecting = false"><Move />移动</button>
      </template>
      <span>{{ connecting && !readonly ? '从一个节点拖到另一个节点' : '拖动节点调整位置' }}<span class="pan-tip">，拖动空白平移</span></span>
    </div>
    <div class="drawing">
      <svg ref="canvas" aria-label="论证图画布" :class="{ connect: connecting && !readonly, dragging: gesture }"
           @wheel.prevent="wheel" @pointerdown="start" @pointermove="drag" @pointerup="end"
           @lostpointercapture="cancel" @pointercancel="cancel" @keydown.esc="cancel">
        <defs>
          <marker :id="arrow" markerWidth="10" markerHeight="10" markerUnits="userSpaceOnUse"
                  refX="9" refY="5" orient="auto">
            <path d="M0 0 L10 5 L0 10 L2 5 Z" fill="var(--ink)" />
          </marker>
        </defs>
        <g v-if="ready" :transform="`translate(${pan.x} ${pan.y}) scale(${scale})`">
          <polyline v-for="(link, i) in links" :key="i" :points="link.points"
                    :class="{ active: selected?.id === link.row }"
                    :marker-end="link.arrow ? 'url(#' + arrow + ')' : undefined" />
          <g v-for="node in nodes" :key="node.id" :data-node="node.id"
             :data-refs="node.refs.map(r => r.id).join(' ')" :transform="`translate(${node.x} ${node.y})`"
             :class="{ active: node.refs.some(r => r.id === selected?.id), target: target?.id === node.id }"
             role="button" tabindex="0" :aria-label="node.refs.map(describe).join('，')"
             @keydown.enter.prevent="pick(node)" @keydown.space.prevent="pick(node)"
             @focus="!gesture && locate(node.id)">
            <title>{{ node.refs.map(describe).join('\n') }}</title>
            <template v-if="node.shape === 'box'">
              <rect :x="-node.width / 2" :y="-node.height / 2" :width="node.width" :height="node.height" rx="5" />
              <text text-anchor="middle" dy=".34em">{{ node.label }}</text>
            </template>
            <template v-else>
              <circle class="hit" r="17" />
              <circle :r="node.width / 2" :class="node.shape" />
              <path v-if="node.shape === 'plus'" d="M-6 0 H6 M0 -6 V6" />
            </template>
          </g>
          <line v-if="gesture?.mode === 'connect' && pointer" :x1="gesture.node!.x" :y1="gesture.node!.y"
                :x2="pointer.x" :y2="pointer.y" :marker-end="'url(#' + arrow + ')'" />
        </g>
      </svg>
      <div v-if="error" class="empty" role="alert">
        <span>{{ error }}</span>
        <button class="outline" @click="retry++">重新生成</button>
      </div>
      <div v-else-if="!ready" class="empty" role="status">正在生成论证图 {{ progress }}%</div>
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
      </button>
    </Modal>
  </section>
</template>

<style scoped>
.relation-graph { container-type: inline-size; min-width: 0; min-height: 0 }
.pane-head { gap: 8px; white-space: nowrap }
select { border: 1px solid var(--line); padding: 4px 6px; border-radius: 5px; color: var(--ink); font: inherit; background: white }
.zoom span { min-width: 40px; text-align: center }
.zoom .icon { width: 29px }
.zoom .lucide { width: 17px }
.modes, .legend { color: var(--gray); font-size: 13px; flex-wrap: wrap }
.modes { padding: 7px 14px; gap: 3px; min-height: 43px }
.modes button { min-height: 29px; gap: 4px }
.modes button[aria-pressed=true] { background: var(--soft); color: var(--teal); border-color: #a2d3cb }
.modes > span { margin-left: 6px }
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
[data-node] { stroke: #52697d; color: var(--ink); fill: white; stroke-width: 1.6 }
.connect [data-node], svg.connect.dragging { cursor: crosshair }
polyline { stroke: #52697d; stroke-width: 1.8; fill: none; stroke-linejoin: round }
text { fill: currentColor; stroke: none; font: 600 16px "Segoe UI", sans-serif }
.solid { fill: currentColor }
.hit { stroke: none; fill: transparent }
[data-node] path { stroke: currentColor; stroke-width: 2 }
[data-node]:hover, [data-node]:focus-visible, .active, .target {
  color: var(--teal); stroke: var(--teal); stroke-width: 2.6;
}
[data-node]:is(:hover, :focus-visible, .active, .target) rect { fill: var(--soft) }
[data-node]:is(:hover, :focus-visible, .active, .target) .hit { fill: #53bcaa4a }
line { stroke: var(--teal); stroke-width: 2; stroke-dasharray: 6 4; pointer-events: none }
.legend { justify-content: center; gap: 2px 16px; padding: 9px 8px }
.legend span { display: flex; align-items: center; gap: 4px }
.legend b { color: var(--ink); font-weight: 600 }
@container (max-width: 470px) {
  .pane-head { padding: 0 10px; gap: 6px }
  .pan-tip { display: none }
  .legend { gap: 2px 9px; font-size: 12px }
  .modes { padding-inline: 8px }
}
@container (max-width: 360px) {
  .pane-head > .lucide { display: none }
  .zoom .icon { width: 23px }
  .modes button { padding-inline: 5px }
  .modes { font-size: 12px }
  .legend { gap: 2px 6px }
}
</style>
