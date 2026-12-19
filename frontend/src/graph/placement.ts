import { bounds } from './geometry'
import type { Diagram, GraphNode, Link, Point } from './layout'

interface Rect extends Point { width: number, height: number }
export interface Block {
  nodes: GraphNode[]
  links: Link[]
  width: number
  height: number
}
export interface Previous {
  diagram: Diagram
  pins: Map<string, Point>
}

const gap = 30

function shift(block: Block, x: number, y: number) {
  for (const point of [...block.nodes, ...block.links.flatMap(link => link.bends)]) {
    point.x += x
    point.y += y
  }
}

export function arrange(blocks: Block[], aspect = 1) {
  const column = 60 + gap
  const span = (block: Block) => Math.ceil((block.width + gap) / column)
  const area = blocks.reduce((sum, b) => sum + span(b) * column * (b.height + gap), 0)
  const count = Math.max(Math.ceil(Math.sqrt(area * aspect) / column), ...blocks.map(span))
  const heights = Array<number>(count).fill(0)
  for (const block of blocks) {
    const width = span(block)
    let start = 0, y = Infinity
    for (let i = 0; i <= count - width; i++) {
      const top = Math.max(...heights.slice(i, i + width))
      if (top < y) {
        start = i
        y = top
      }
    }
    heights.fill(y + block.height + gap, start, start + width)
    shift(block, start * column + (width * column - gap - block.width) / 2, y)
  }
}

function intersects(a: Rect, b: Rect, padding = gap) {
  return Math.abs(a.x - b.x) < (a.width + b.width) / 2 + padding - 1e-6 &&
    Math.abs(a.y - b.y) < (a.height + b.height) / 2 + padding - 1e-6
}

// 沿两个坐标轴分别寻找最近的空位。每个区间都是一个障碍物投影到中心坐标的禁区。
function nearest(rect: Rect, obstacles: Rect[], frame: Rect, vacancies: Point[] = []) {
  function options(axis: 'x' | 'y', size: 'width' | 'height') {
    const cross = axis === 'x' ? 'y' : 'x'
    const breadth = size === 'width' ? 'height' : 'width'
    const intervals = obstacles
      .filter(b => Math.abs(b[cross] - rect[cross]) < (b[breadth] + rect[breadth]) / 2 + gap)
      .map(b => {
        const extent = (b[size] + rect[size]) / 2 + gap
        return { min: b[axis] - extent, max: b[axis] + extent }
      }).sort((a, b) => a.min - b.min)
    let before = rect[axis], after = rect[axis]
    for (const { min, max } of intervals) if (after > min && after < max) after = max
    for (const { min, max } of intervals.reverse()) if (before > min && before < max) before = min
    return [{ ...rect, [axis]: before }, { ...rect, [axis]: after }]
  }
  function score(b: Rect) {
    const dx = Math.max(0, Math.abs(b.x - frame.x) + (b.width - frame.width) / 2)
    const dy = Math.max(0, Math.abs(b.y - frame.y) + (b.height - frame.height) / 2)
    return Math.hypot(rect.x - b.x, rect.y - b.y) + 3 * (dx + dy)
  }
  if (!obstacles.some(b => intersects(rect, b))) return rect
  const free = vacancies.map(({ x, y }) => ({ ...rect, x, y }))
  const choices = [...options('x', 'width'), ...options('y', 'height'), ...free]
  return choices.sort((a, b) => score(a) - score(b)).find(p => !obstacles.some(b => intersects(p, b)))!
}

export function incremental({ diagram, pins }: Previous) {
  const old = new Map(diagram.nodes.map(n => [n.id, n]))
  const connected = new Map(diagram.groups.flatMap(ids => ids.map(id => [id, ids] as const)))
  const paths = new Map<string, Link[]>()
  for (const link of diagram.links) {
    const outgoing = paths.get(link.from) ?? []
    outgoing.push(link)
    paths.set(link.from, outgoing)
  }
  const occupied: Rect[] = []

  function reuse(nodes: GraphNode[], links: Link[]) {
    const ids = connected.get(nodes[0].id)
    if (!ids || ids.length !== nodes.length || nodes.some(n =>
      connected.get(n.id) !== ids || old.get(n.id)?.width !== n.width || old.get(n.id)?.height !== n.height
    )) return false
    const prior = nodes.flatMap(n => paths.get(n.id) ?? [])
    if (prior.length !== links.length || prior.some((p, i) =>
      p.row !== links[i].row || p.from !== links[i].from || p.to !== links[i].to
    )) return false
    for (const node of nodes) {
      const { x, y } = old.get(node.id)!
      Object.assign(node, { x, y })
    }
    links.forEach((link, i) => { link.bends = prior[i].bends })
    occupied.push(bounds(nodes, prior.flatMap(link => link.bends)))
    return true
  }

  function place(blocks: Block[], isolated: Block[], nodes: Map<string, GraphNode>) {
    const frame = bounds(diagram.nodes, [])
    const fixed: GraphNode[] = []
    for (const [id, point] of pins) {
      const node = nodes.get(id)
      if (node) fixed.push({ ...node, ...point })
    }
    for (const block of blocks) {
      const { width, height } = block
      const existing = block.nodes.filter(n => old.has(n.id))
      const core = existing.filter(n => connected.has(n.id))
      const anchor = existing.find(n => pins.has(n.id))
      const base = anchor ? [anchor] : core.length ? core : existing
      function align(axis: 'x' | 'y', size: number, extent: number) {
        if (!base.length) return frame[axis]
        const desired = size / 2 + base.reduce((sum, n) =>
          sum + (pins.get(n.id) ?? old.get(n.id)!)[axis] - n[axis], 0) / base.length
        const limit = Math.max(0, (extent - size) / 2)
        return anchor ? desired : Math.max(frame[axis] - limit, Math.min(frame[axis] + limit, desired))
      }
      const ideal = { width, height, x: align('x', width, frame.width), y: align('y', height, frame.height) }
      const barriers = [...occupied, ...fixed.filter(pin => !block.nodes.some(n => n.id === pin.id))]
      const box = nearest(ideal, barriers, frame)
      shift(block, box.x - width / 2, box.y - height / 2)
      // 多个手工位置未必满足分层布局。只挪开压住手工节点的自动图元，相关折线须重算。
      for (const node of block.nodes) {
        if (pins.has(node.id) || !fixed.some(pin => intersects(node, pin, 20))) continue
        const others = block.nodes.filter(other => other !== node && !pins.has(other.id))
        Object.assign(node, nearest(node, [...occupied, ...fixed, ...others], frame))
        for (const link of block.links) if (link.from === node.id || link.to === node.id) link.bends = []
        occupied.push(node)
      }
      occupied.push(box)
    }

    // 孤立命题优先留在原格，只有被新图占用的格子需要腾空。
    occupied.push(...fixed)
    const displaced: GraphNode[] = []
    const single = new Set(isolated.map(b => b.nodes[0].id))
    const free = diagram.nodes.filter(n => !connected.has(n.id) && !single.has(n.id))
    for (const { nodes: [node] } of isolated) {
      const { x, y } = pins.get(node.id) ?? old.get(node.id) ?? frame
      Object.assign(node, { x, y })
      if (pins.has(node.id)) continue
      if (occupied.some(b => intersects(node, b))) displaced.push(node)
      else occupied.push(node)
    }
    for (const node of displaced) {
      Object.assign(node, nearest(node, occupied, frame, free))
      occupied.push(node)
    }
  }
  return { reuse, place }
}
