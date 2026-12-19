import type { GraphNode, Point } from './layout'

export function bounds(nodes: GraphNode[], bends: Point[]) {
  const left = Math.min(...nodes.map(n => n.x - n.width / 2), ...bends.map(p => p.x))
  const top = Math.min(...nodes.map(n => n.y - n.height / 2), ...bends.map(p => p.y))
  const right = Math.max(...nodes.map(n => n.x + n.width / 2), ...bends.map(p => p.x))
  const bottom = Math.max(...nodes.map(n => n.y + n.height / 2), ...bends.map(p => p.y))
  return { x: (left + right) / 2, y: (top + bottom) / 2, width: right - left, height: bottom - top }
}

function boundary(node: GraphNode, toward: Point) {
  const x = toward.x - node.x, y = toward.y - node.y
  const factor = node.shape === 'box'
    ? Math.max(Math.abs(x) / node.width, Math.abs(y) / node.height) * 2
    : Math.hypot(x, y) * 2 / node.width
  return factor ? { x: node.x + x / factor, y: node.y + y / factor } : node
}

export function route(from: GraphNode, to: GraphNode, bends: Point[]) {
  const start = boundary(from, bends[0] ?? to)
  const end = boundary(to, bends.at(-1) ?? from)
  return [start, ...bends, end].map(p => p.x + ',' + p.y).join(' ')
}
