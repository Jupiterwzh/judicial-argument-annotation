import { computed, onBeforeUnmount, onMounted, ref, shallowRef, useTemplateRef, watch, type ShallowRef } from 'vue'
import { bounds, route } from './geometry'
import type { Diagram, GraphNode, Point } from './layout'

interface Gesture {
  id: number
  mode: 'pan' | 'move' | 'connect'
  start: Point
  origin: Point
  node?: GraphNode
}

export function useViewport(
  diagram: ShallowRef<Diagram>,
  connectMode: () => boolean,
  pick: (node: GraphNode, target?: GraphNode) => void,
) {
  const canvas = useTemplateRef<SVGSVGElement>('canvas')
  const group = ref(-1)
  const offsets = ref(new Map<string, Point>())
  const scale = ref(1)
  const pan = ref({ x: 0, y: 0 })
  const gesture = shallowRef<Gesture>()
  const pointer = ref<Point>()
  const target = shallowRef<GraphNode>()

  const nodes = computed(() => {
    const part = diagram.value.groups[group.value]
    const ids = part && new Set(part)
    return diagram.value.nodes.filter(node => !ids || ids.has(node.id)).map(node => {
      const shift = offsets.value.get(node.id)
      return shift ? { ...node, x: node.x + shift.x, y: node.y + shift.y } : node
    })
  })
  const links = computed(() => {
    const byId = new Map(nodes.value.map(n => [n.id, n]))
    return diagram.value.links.filter(link => byId.has(link.from)).map(link => {
      const bends = offsets.value.has(link.from) || offsets.value.has(link.to) ? [] : link.bends
      return { ...link, bends, points: route(byId.get(link.from)!, byId.get(link.to)!, bends) }
    })
  })

  function center(point: Point) {
    const { clientWidth, clientHeight } = canvas.value!
    pan.value = { x: clientWidth / 2 - point.x * scale.value, y: clientHeight / 2 - point.y * scale.value }
  }
  function fit() {
    const svg = canvas.value
    if (!svg?.clientWidth || !svg.clientHeight || !nodes.value.length) return
    const box = bounds(nodes.value, links.value.flatMap(link => link.bends))
    scale.value = Math.min(1.35, svg.clientWidth / (box.width + 48), svg.clientHeight / (box.height + 48))
    center(box)
  }
  function zoom(factor: number, x = canvas.value!.clientWidth / 2, y = canvas.value!.clientHeight / 2) {
    if (gesture.value) return
    const next = Math.min(4, Math.max(0.05, scale.value * factor))
    const ratio = next / scale.value
    pan.value = { x: x + (pan.value.x - x) * ratio, y: y + (pan.value.y - y) * ratio }
    scale.value = next
  }
  function wheel(event: WheelEvent) {
    const rect = canvas.value!.getBoundingClientRect()
    zoom(event.deltaY < 0 ? 1.12 : 1 / 1.12, event.clientX - rect.left, event.clientY - rect.top)
  }
  function locate(id: string) {
    const node = diagram.value.nodes.find(n => n.refs.some(arg => arg.id === id))
    if (!node || !canvas.value) return
    if (!nodes.value.some(n => n.id === node.id)) {
      group.value = -1
      fit()
    }
    const shifted = nodes.value.find(n => n.id === node.id)!
    const { clientWidth, clientHeight } = canvas.value
    const x = shifted.x * scale.value + pan.value.x
    const y = shifted.y * scale.value + pan.value.y
    const margin = shifted.width * scale.value / 2 + 12
    if (scale.value < 0.7 || x < margin || x > clientWidth - margin ||
        y < 30 || y > clientHeight - 30) {
      scale.value = Math.max(1, scale.value)
      center(shifted)
    }
  }
  function reset() {
    offsets.value.clear()
    fit()
  }
  function cancel() {
    gesture.value = undefined
    target.value = undefined
    pointer.value = undefined
  }

  function hit(element: Element | null) {
    const id = element?.closest('[data-node]')?.getAttribute('data-node')
    if (id && canvas.value?.contains(element)) return nodes.value.find(n => n.id === id)
  }
  function start(event: PointerEvent) {
    if (event.button !== 0 || gesture.value) return
    const node = hit(event.target as Element)
    const origin = node ? offsets.value.get(node.id) ?? { x: 0, y: 0 } : pan.value
    canvas.value!.setPointerCapture(event.pointerId)
    gesture.value = {
      id: event.pointerId, start: { x: event.clientX, y: event.clientY }, origin, node,
      mode: !node ? 'pan' : connectMode() ? 'connect' : 'move',
    }
  }
  function drag(event: PointerEvent) {
    const g = gesture.value
    if (!g || event.pointerId !== g.id) return
    const dx = event.clientX - g.start.x, dy = event.clientY - g.start.y
    if (!pointer.value && Math.hypot(dx, dy) < 4) return
    const rect = canvas.value!.getBoundingClientRect()
    pointer.value = {
      x: (event.clientX - rect.left - pan.value.x) / scale.value,
      y: (event.clientY - rect.top - pan.value.y) / scale.value,
    }
    if (g.mode === 'pan') pan.value = { x: g.origin.x + dx, y: g.origin.y + dy }
    if (g.mode === 'move') {
      offsets.value.set(g.node!.id, { x: g.origin.x + dx / scale.value, y: g.origin.y + dy / scale.value })
    }
    if (g.mode === 'connect') {
      const under = hit(document.elementFromPoint(event.clientX, event.clientY))
      target.value = under?.id !== g.node!.id ? under : undefined
    }
  }
  function end(event: PointerEvent) {
    const g = gesture.value
    if (!g || g.id !== event.pointerId) return
    drag(event)
    if (g.node && (!pointer.value || target.value)) pick(g.node, target.value)
    cancel()
  }
  watch(diagram, () => {
    cancel()
    group.value = -1
    reset()
  })
  watch(connectMode, cancel)
  let resize: ResizeObserver
  onMounted(() => {
    resize = new ResizeObserver(fit)
    resize.observe(canvas.value!)
  })
  onBeforeUnmount(() => resize.disconnect())
  return {
    group, scale, pan, nodes, links, pointer, target, gesture,
    fit, zoom, wheel, locate, reset, start, drag, end, cancel,
  }
}
