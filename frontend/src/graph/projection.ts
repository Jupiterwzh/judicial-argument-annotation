import type { RelationType, Row } from '../core/relations'
import type { GraphInput, GraphNode, Link } from './layout'
import { boxWidth } from './geometry'

const symbols = {
  support: { shape: 'solid', mode: 'directed' },
  attack: { shape: 'hollow', mode: 'directed' },
  match: { shape: 'plus', mode: 'directed' },
  joint: { shape: 'plus', mode: 'group' },
  identity: { shape: 'box', mode: 'merge' },
  directed: { shape: 'tag', mode: 'directed' },
  group: { shape: 'tag', mode: 'group' },
} as const satisfies Record<
  RelationType['symbol'],
  {
    shape: GraphNode['shape']
    mode: 'directed' | 'group' | 'merge'
  }
>

export const iconSize = 22
const markerHeights = { icon: iconSize, tag: 26, plus: 22, solid: 15, hollow: 15 }

function iconUrl({ symbol, iconSvg }: GraphInput['types'][number]) {
  if (symbols[symbol]?.shape === 'tag' && iconSvg) {
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(iconSvg)
  }
}

export function legend(type: GraphInput['types'][number]) {
  const { code, symbol } = type
  if (!Object.hasOwn(symbols, symbol)) return code
  const { shape, mode } = symbols[symbol]
  if (mode === 'merge') return 'P/P'
  const src = iconUrl(type)
  if (src)
    return mode === 'group' ? { before: '─', src, after: '─' } : { before: '', src, after: '→' }
  const mark = shape === 'tag' ? code : { solid: '●', hollow: '○', plus: '⊕' }[shape]
  return mode === 'group' ? '─' + mark + '─' : mark + '→'
}

// 合框、共用符号只改变图元。每一处引用仍可按原编号定位，不能从图的邻接关系重建参数。
export function project({ propositions, rows, types }: GraphInput) {
  const definitions = new Map(types.map((type) => [type.code, type.symbol]))
  const icons = new Map(types.map((type) => [type.code, iconUrl(type)]))
  const byId = new Map(rows.map((row) => [row.id, row]))
  function symbol(row: Row) {
    const value = definitions.get(row.type)
    if (!value) throw new Error(`缺少 ${row.type} 的图示定义`)
    if (!Object.hasOwn(symbols, value)) throw new Error(`不支持 ${row.type} 的图示符号 ${value}`)
    return value
  }

  const identities = new Map(propositions.map((id) => [id, new Set<string>()]))
  for (const row of rows) {
    if (symbols[symbol(row)].mode !== 'merge') continue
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
      id: ids[0],
      shape: 'box',
      label,
      refs: ids.map((id) => ({ kind: 'P', id })),
      width: boxWidth(ids),
      height: 36,
      x: 0,
      y: 0,
    })
    for (const id of ids) anchors.set(id, ids[0])
  }

  // 先分配图元，再连线，允许外层关系在表中排在内层关系之前。
  for (const row of rows) {
    const kind = symbol(row)
    const first = row.args[0]
    const { shape: defaultShape, mode } = symbols[kind]
    if (mode === 'merge') {
      anchors.set(row.id, anchors.get(first.id)!)
    } else if (kind === 'match' && first.kind === 'R' && symbol(byId.get(first.id)!) === 'joint') {
      anchors.set(row.id, first.id)
    } else {
      anchors.set(row.id, row.id)
      const iconUrl = icons.get(row.type)
      const shape = iconUrl ? 'icon' : defaultShape
      const label = shape === 'tag' ? row.type : ''
      const height = markerHeights[shape]
      const width = label ? Math.max(32, label.length * 13 + 14) : height
      nodes.set(row.id, { id: row.id, refs: [], shape, iconUrl, label, width, height, x: 0, y: 0 })
    }
  }
  for (const row of rows) {
    const kind = symbol(row)
    const anchor = anchors.get(row.id)!
    nodes.get(anchor)!.refs.push({ kind: 'R', id: row.id })
    const { mode } = symbols[kind]
    if (mode === 'merge') continue
    if (mode === 'group') {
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
