import {
  computed,
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  useTemplateRef,
  watch,
  type Ref,
  type ShallowRef,
} from 'vue'
import {
  bounds,
  marqueeSelection,
  nodeTargets,
  portOffsets,
  route,
  targetGroups,
  type GraphTarget,
} from './geometry'
import type { Ref as Item } from '../core/relations'
import type { Diagram, Point } from './layout'

interface Gesture {
  id: number
  mode: 'pan' | 'move' | 'connect' | 'marquee'
  shift: boolean
  viaSpace: boolean
  start: Point
  origin: Point
  source?: GraphTarget
  moving?: Map<string, Point>
  replacement?: Item[]
  background: boolean
}

export function useViewport(
  diagram: ShallowRef<Diagram>,
  pins: Ref<Map<string, Point>>,
  rebuild: () => void,
  pick: (source: GraphTarget, anchor: Point, target?: GraphTarget, shift?: boolean) => void,
  clearSelection: () => void,
  canConnect: (source: GraphTarget, target: GraphTarget) => boolean,
  tools: { hand: boolean; quick: boolean; arguments?: (Item | null)[]; selection: Item[] },
  commitSelection: (items: Item[]) => void,
  preview: () => Pick<Diagram, 'nodes' | 'links'> | undefined,
) {
  const canvas = useTemplateRef<SVGSVGElement>('canvas')
  const group = ref(-1)
  const scale = ref(1)
  const pan = ref({ x: 0, y: 0 })
  const gesture = shallowRef<Gesture>()
  const pointer = ref<Point>()
  const target = shallowRef<GraphTarget>()
  const height = ref(0)
  const space = ref(false)
  const panning = computed(() =>
    gesture.value ? gesture.value.mode === 'pan' : tools.hand || space.value,
  )
  let fitting = true
  let rebuilding = false

  // 正式图仍管理分组、缩放及视口，预览只替换当前渲染内容。
  const displayed = computed(() => preview() ?? diagram.value)
  const visible = computed(() => {
    const part = diagram.value.groups[group.value]
    const ids = part && new Set(part)
    const graph = displayed.value
    if (!ids) return graph.nodes
    if (graph !== diagram.value) {
      const refs = new Set(
        diagram.value.nodes.filter((n) => ids.has(n.id)).flatMap((n) => n.refs.map((r) => r.id)),
      )
      for (const node of graph.nodes) if (node.refs.some((r) => refs.has(r.id))) ids.add(node.id)
      const adjacent = new Map(graph.nodes.map((n) => [n.id, new Set<string>()]))
      for (const link of graph.links) {
        adjacent.get(link.from)!.add(link.to)
        adjacent.get(link.to)!.add(link.from)
      }
      for (const id of ids) for (const neighbour of adjacent.get(id) ?? []) ids.add(neighbour)
    }
    return graph.nodes.filter((node) => ids.has(node.id))
  })
  const endpoints = computed(() => visible.value.flatMap(targetGroups))
  // 移动过程中只预览坐标。松开时统一写入固定位置，取消手势则保留原布局。
  const movement = computed(() => {
    const g = gesture.value
    if (!g?.moving || !pointer.value) return
    const dx = pointer.value.x - g.origin.x,
      dy = pointer.value.y - g.origin.y
    const positions = new Map<string, Point>()
    for (const [id, point] of g.moving) positions.set(id, { x: point.x + dx, y: point.y + dy })
    return positions
  })
  const nodes = computed(() =>
    visible.value.map((node) => {
      const point =
        movement.value?.get(node.id) ??
        (displayed.value === diagram.value && pins.value.get(node.id))
      return point ? { ...node, ...point } : node
    }),
  )
  const links = computed(() => {
    const byId = new Map(nodes.value.map((n) => [n.id, n]))
    const moved = (id: string) => movement.value?.has(id) || pins.value.has(id)
    return displayed.value.links
      .filter((link) => byId.has(link.from) && byId.has(link.to))
      .map((link) => {
        const bends = moved(link.from) || moved(link.to) ? [] : link.bends
        return { ...link, bends, points: route(byId.get(link.from)!, byId.get(link.to)!, bends) }
      })
  })
  const shapes = computed(() => {
    const ports = portOffsets(nodes.value, links.value)
    return nodes.value.map((node) => ({ node, parts: nodeTargets(node, ports.get(node.id)!) }))
  })
  const targets = computed(
    () =>
      new Map(shapes.value.flatMap(({ parts }) => parts.map((part) => [part.id, part] as const))),
  )
  const marquee = computed(() => {
    const g = gesture.value
    if (g?.mode !== 'marquee' || !pointer.value) return
    return marqueeSelection(
      targets.value.values(),
      g.origin,
      pointer.value,
      g.shift ? tools.selection : [],
    )
  })
  const dropTargets = computed(() => {
    const g = gesture.value
    if (g?.mode !== 'connect') return
    const source = g.source!
    return new Set(
      [...targets.value.values()].filter((part) => part !== source && canConnect(source, part)),
    )
  })

  function fit() {
    fitting = true
    const svg = canvas.value
    if (!svg?.clientWidth || !svg.clientHeight || !nodes.value.length) return
    const box = bounds(
      nodes.value,
      links.value.flatMap((link) => link.bends),
    )
    // 选中栏浮在画布顶部，选中与取消时保持视图不动。
    const top = Math.min(32, svg.clientHeight / 2)
    const k = Math.min(
      1.35,
      svg.clientWidth / (box.width + 48),
      (svg.clientHeight - top) / (box.height + 24),
    )
    scale.value = k
    pan.value = {
      x: svg.clientWidth / 2 - box.x * k,
      y: Math.max(svg.clientHeight / 2, top + (box.height * k) / 2) - box.y * k,
    }
  }
  function zoom(
    factor: number,
    x = canvas.value!.clientWidth / 2,
    y = canvas.value!.clientHeight / 2,
  ) {
    if (gesture.value) return
    fitting = false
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
    const node = displayed.value.nodes.find((n) => n.refs.some((arg) => arg.id === id))
    if (!node || !canvas.value) return
    if (!nodes.value.some((n) => n.id === node.id)) {
      group.value = -1
      fit()
    }
    const shifted = nodes.value.find((n) => n.id === node.id)!
    const { clientWidth, clientHeight } = canvas.value
    const part = targets.value.get(id)
    const x = (shifted.x + (part?.x ?? 0)) * scale.value + pan.value.x
    const y = shifted.y * scale.value + pan.value.y
    const marginX = Math.min(
      clientWidth / 2,
      ((part?.width ?? shifted.width) / 2 + 20) * scale.value,
    )
    const marginY = Math.min(clientHeight / 2, 32 * scale.value)
    const dx = Math.max(marginX - x, Math.min(0, clientWidth - marginX - x))
    const dy = Math.max(marginY - y, Math.min(0, clientHeight - marginY - y))
    if (dx || dy) pan.value = { x: pan.value.x + dx, y: pan.value.y + dy }
  }
  function reset() {
    rebuilding = true
    rebuild()
  }
  function cancel() {
    const id = gesture.value?.id
    if (id !== undefined && canvas.value?.hasPointerCapture(id))
      canvas.value.releasePointerCapture(id)
    gesture.value = undefined
    target.value = undefined
    pointer.value = undefined
  }
  function keyDown(event: KeyboardEvent) {
    if (
      event.code === 'Space' &&
      !event.isComposing &&
      !event.defaultPrevented &&
      !event.ctrlKey &&
      !event.altKey &&
      !event.metaKey &&
      !document.querySelector('dialog[open],.relation-choices:popover-open')
    ) {
      const element = event.target
      if (
        element instanceof Element &&
        (element.closest('input,textarea,select,[contenteditable]') ||
          (element.closest('button,[role=button]') && !canvas.value?.matches(':hover')))
      )
        return
      event.preventDefault()
      event.stopPropagation()
      space.value = true
    }
    if (event.key !== 'Escape' || !gesture.value) return
    event.preventDefault()
    event.stopPropagation()
    cancel()
  }

  function keyUp(event: KeyboardEvent) {
    if (event.code !== 'Space') return
    space.value = false
    if (gesture.value?.viaSpace) cancel()
  }
  function blur() {
    space.value = false
    cancel()
  }

  function hit(element: Element | null) {
    const id = element?.closest('[data-ref]')?.getAttribute('data-ref')
    if (id && canvas.value?.contains(element)) return targets.value.get(id)
  }
  function toDiagram(event: PointerEvent) {
    const rect = canvas.value!.getBoundingClientRect()
    return {
      x: (event.clientX - rect.left - pan.value.x) / scale.value,
      y: (event.clientY - rect.top - pan.value.y) / scale.value,
    }
  }
  function start(event: PointerEvent) {
    if ((event.button !== 0 && event.button !== 2) || gesture.value) return
    const element = event.target as Element
    const panOnly = event.button === 2 || panning.value
    const source = panOnly ? undefined : hit(element)
    const background = !panOnly && element === canvas.value
    const mode = source
      ? element.closest('[data-port]')
        ? 'connect'
        : 'move'
      : background && !tools.quick && !tools.arguments
        ? 'marquee'
        : 'pan'
    const origin = mode === 'pan' ? pan.value : toDiagram(event)
    const selected = new Set(tools.selection.map((item) => item.id))
    const groupMove = source?.refs.some((item) => selected.has(item.id))
    const moving =
      mode === 'move'
        ? new Map(
            nodes.value
              .filter(
                (node) =>
                  node === source!.node ||
                  (groupMove && node.refs.some((item) => selected.has(item.id))),
              )
              .map((node) => [node.id, { x: node.x, y: node.y }]),
          )
        : undefined
    const replacement =
      moving && !groupMove && !tools.quick && !tools.arguments ? source?.refs : undefined
    canvas.value!.setPointerCapture(event.pointerId)
    gesture.value = {
      id: event.pointerId,
      start: { x: event.clientX, y: event.clientY },
      origin,
      source,
      background,
      mode,
      moving,
      replacement,
      shift: event.shiftKey,
      viaSpace: event.button === 0 && !tools.hand && space.value,
    }
  }
  function drag(event: PointerEvent) {
    const g = gesture.value
    if (!g || event.pointerId !== g.id) return
    const dx = event.clientX - g.start.x,
      dy = event.clientY - g.start.y
    if (!pointer.value && Math.hypot(dx, dy) < 4) return
    pointer.value = toDiagram(event)
    if (g.mode === 'pan') {
      fitting = false
      pan.value = { x: g.origin.x + dx, y: g.origin.y + dy }
    }
    if (g.mode === 'connect') {
      const under = hit(document.elementFromPoint(event.clientX, event.clientY))
      target.value = under && dropTargets.value?.has(under) ? under : undefined
    }
  }
  function end(event: PointerEvent) {
    const g = gesture.value
    if (!g || g.id !== event.pointerId) return
    drag(event)
    if (movement.value) {
      fitting = false
      for (const [id, point] of movement.value) pins.value.set(id, point)
      if (g.replacement) commitSelection(g.replacement)
    } else if (marquee.value) commitSelection(marquee.value.selection)
    else if (g.background && !pointer.value) clearSelection()
    if (g.source && (!pointer.value || target.value)) {
      pick(g.source, { x: event.clientX, y: event.clientY }, target.value, event.shiftKey)
    }
    cancel()
  }
  watch(diagram, (next, previous) => {
    cancel()
    const current = previous.groups[group.value]
    if (current) {
      const ids = new Set(current)
      let best = 0
      group.value = -1
      next.groups.forEach((members, index) => {
        const count = members.filter((id) => ids.has(id)).length
        if (count > best) {
          best = count
          group.value = index
        }
      })
    }
    if (rebuilding || !previous.nodes.length) fit()
    else if (fitting && canvas.value) {
      const { clientWidth, clientHeight } = canvas.value
      const clipped = nodes.value.some((n) => {
        const x = n.x * scale.value + pan.value.x,
          y = n.y * scale.value + pan.value.y
        const dx = (n.width / 2 + 20) * scale.value
        const dy = (n.height / 2 + (n.shape === 'box' && n.refs.length > 1 ? 14 : 0)) * scale.value
        return x < dx || x > clientWidth - dx || y < dy || y > clientHeight - dy
      })
      if (clipped) fit()
    }
    rebuilding = false
  })
  let resize: ResizeObserver
  onMounted(() => {
    resize = new ResizeObserver(() => {
      height.value = canvas.value!.clientHeight
      if (fitting) fit()
    })
    resize.observe(canvas.value!)
    window.addEventListener('keydown', keyDown, true)
    window.addEventListener('keyup', keyUp, true)
    window.addEventListener('blur', blur)
  })
  onBeforeUnmount(() => {
    resize.disconnect()
    window.removeEventListener('keydown', keyDown, true)
    window.removeEventListener('keyup', keyUp, true)
    window.removeEventListener('blur', blur)
  })
  return {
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
  }
}
