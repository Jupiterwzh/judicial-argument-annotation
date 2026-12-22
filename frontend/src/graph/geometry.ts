import type { GraphNode, Link, Point } from './layout'
import type { Ref } from '../core/relations'

export function boxWidth(ids: string[]) {
  const longest = Math.max(...ids.map((id) => id.length))
  return ids.length * Math.max(ids.length === 1 ? 60 : 46, longest * 10 + 20)
}

function rectangular(node: GraphNode) {
  return node.shape === 'box' || node.shape === 'tag'
}

export interface GraphTarget {
  node: GraphNode
  id: string
  refs: Ref[]
  x: number
  width: number
  port: Point
}

// 一个命题编号对应一个热区。共用 ⊕ 的关系没有独立位置，须保留全部候选。
export function targetGroups(node: GraphNode) {
  return node.shape === 'box'
    ? node.refs.filter((item) => item.kind === 'P').map((item) => [item])
    : [node.refs]
}

export function nodeTargets(node: GraphNode, port: Point): GraphTarget[] {
  const groups = targetGroups(node)
  const width = node.width / groups.length
  return groups.map((refs, i) => ({
    node,
    id: refs[0].id,
    refs,
    width,
    x: (i + 0.5) * width - node.width / 2,
    port: groups.length === 1 ? port : { x: 0, y: node.height / 2 + 4 },
  }))
}

export function marqueeSelection(
  parts: Iterable<GraphTarget>,
  start: Point,
  end: Point,
  existing: Ref[],
) {
  const x = Math.min(start.x, end.x),
    y = Math.min(start.y, end.y)
  const width = Math.abs(end.x - start.x),
    height = Math.abs(end.y - start.y)
  const items = new Map(existing.map((item) => [item.id, item]))
  for (const { node, refs, x: offset, width: partWidth } of parts) {
    const cx = node.x + offset
    const dx = Math.max(x - cx, 0, cx - x - width)
    const dy = Math.max(y - node.y, 0, node.y - y - height)
    const intersects = rectangular(node)
      ? dx <= partWidth / 2 && dy <= node.height / 2
      : Math.hypot(dx, dy) <= node.width / 2
    if (intersects) for (const item of refs) items.set(item.id, item)
  }
  return { x, y, width, height, selection: [...items.values()] }
}

export function bounds(nodes: GraphNode[], bends: Point[]) {
  const left = Math.min(...nodes.map((n) => n.x - n.width / 2), ...bends.map((p) => p.x))
  const top = Math.min(...nodes.map((n) => n.y - n.height / 2), ...bends.map((p) => p.y))
  const right = Math.max(...nodes.map((n) => n.x + n.width / 2), ...bends.map((p) => p.x))
  const bottom = Math.max(...nodes.map((n) => n.y + n.height / 2), ...bends.map((p) => p.y))
  return { x: (left + right) / 2, y: (top + bottom) / 2, width: right - left, height: bottom - top }
}

function boundary(node: GraphNode, toward: Point) {
  const x = toward.x - node.x,
    y = toward.y - node.y
  const factor = rectangular(node)
    ? Math.max(Math.abs(x) / node.width, Math.abs(y) / node.height) * 2
    : (Math.hypot(x, y) * 2) / node.width
  return factor ? { x: node.x + x / factor, y: node.y + y / factor } : node
}

export function route(from: GraphNode, to: GraphNode, bends: Point[]) {
  const start = boundary(from, bends[0] ?? to)
  const end = boundary(to, bends.at(-1) ?? from)
  return [start, ...bends, end].map((p) => p.x + ',' + p.y).join(' ')
}

// 连接点优先靠右。与箭头争用同一段边界时，沿图元外围找出留白最足的位置。
export function portOffsets(nodes: GraphNode[], links: Link[]) {
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const rays = new Map(nodes.map((n) => [n.id, [] as Point[]]))
  for (const link of links) {
    rays.get(link.from)!.push(link.bends[0] ?? byId.get(link.to)!)
    rays.get(link.to)!.push(link.bends.at(-1) ?? byId.get(link.from)!)
  }
  function offset(node: GraphNode) {
    const points = rays.get(node.id)!
    const radius = node.width / 2 + 10
    let best = { x: radius, y: 0 }
    if (!points.length) return best
    let clearance = -1
    for (const step of rectangular(node) ? [0, 4] : [0, 1, -1, 2, -2, 3, -3, 4]) {
      const angle = (step * Math.PI) / 4
      const x = radius * Math.cos(angle),
        y = radius * Math.sin(angle)
      let distance = radius
      for (const point of points) {
        const dx = point.x - node.x,
          dy = point.y - node.y
        if (dx * x + dy * y > 0)
          distance = Math.min(distance, Math.abs(dx * y - dy * x) / Math.hypot(dx, dy))
      }
      if (distance > clearance) {
        best = { x, y }
        clearance = distance
      }
      if (distance >= 15) break
    }
    return best
  }
  return new Map(nodes.map((n) => [n.id, offset(n)]))
}
