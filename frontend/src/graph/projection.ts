import type { RelationType, Row } from '../core/relations'
import type { GraphInput, GraphNode, Link } from './layout'
import { boxWidth } from './geometry'

const shapes: Record<RelationType['symbol'], GraphNode['shape']> = {
  support: 'solid', attack: 'hollow', match: 'plus', joint: 'plus', identity: 'box',
}

// 合框、共用符号只改变图元。每一处引用仍可按原编号定位，不能从图的邻接关系重建参数。
export function project({ propositions, rows, types }: GraphInput) {
  const definitions = new Map(types.map(type => [type.code, type.symbol]))
  const byId = new Map(rows.map(row => [row.id, row]))
  function symbol(row: Row) {
    const value = definitions.get(row.type)
    if (!value) throw new Error(`缺少 ${row.type} 的图示定义`)
    if (!Object.hasOwn(shapes, value)) throw new Error(`不支持 ${row.type} 的图示符号 ${value}`)
    return value
  }

  const identities = new Map(propositions.map(id => [id, new Set<string>()]))
  for (const row of rows) {
    if (symbol(row) !== 'identity') continue
    const [first, ...others] = row.args
    for (const arg of others) {
      identities.get(first.id)!.add(arg.id)
      identities.get(arg.id)!.add(first.id)
    }
  }
  const nodes = new Map<string, GraphNode>()
  const anchors = new Map<string, string>()
  const links: Link[] = []
  const order = new Map(propositions.map((id, i) => [id, i]))
  for (const id of propositions) {
    if (anchors.has(id)) continue
    const members = new Set([id])
    for (const member of members) for (const other of identities.get(member)!) members.add(other)
    const ids = [...members]
    ids.sort((a, b) => order.get(a)! - order.get(b)!)
    const label = ids.join('/')
    nodes.set(ids[0], {
      id: ids[0], shape: 'box', label, refs: ids.map(id => ({ kind: 'P', id })),
      width: boxWidth(ids), height: 36, x: 0, y: 0,
    })
    for (const id of ids) anchors.set(id, ids[0])
  }

  // 先分配图元，再连线，允许外层关系在表中排在内层关系之前。
  for (const row of rows) {
    const kind = symbol(row)
    const first = row.args[0]
    if (kind === 'identity') {
      anchors.set(row.id, anchors.get(first.id)!)
    } else if (kind === 'match' && first.kind === 'R' && symbol(byId.get(first.id)!) === 'joint') {
      anchors.set(row.id, first.id)
    } else {
      anchors.set(row.id, row.id)
      const shape = shapes[kind]
      const size = shape === 'plus' ? 22 : 15
      nodes.set(row.id, { id: row.id, refs: [], shape, label: '', width: size, height: size, x: 0, y: 0 })
    }
  }
  for (const row of rows) {
    const kind = symbol(row)
    const anchor = anchors.get(row.id)!
    nodes.get(anchor)!.refs.push({ kind: 'R', id: row.id })
    if (kind === 'identity') continue
    if (kind === 'joint') {
      for (const arg of row.args) {
        links.push({ row: row.id, from: anchors.get(arg.id)!, to: anchor, arrow: false, bends: [] })
      }
      continue
    }
    const [first, second] = row.args
    const inner = first.kind === 'R' && byId.get(first.id)
    const source = kind === 'support' && inner && symbol(inner) === 'match' ? inner.args[1] : first
    const from = anchors.get(source.id)!
    if (from !== anchor) links.push({ row: row.id, from, to: anchor, arrow: false, bends: [] })
    links.push({ row: row.id, from: anchor, to: anchors.get(second.id)!, arrow: true, bends: [] })
  }
  return { nodes, links }
}
