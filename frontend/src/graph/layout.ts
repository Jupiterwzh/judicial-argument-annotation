import dagre from '@dagrejs/dagre'
import type { Ref, RelationType, Row } from '../core/relations'

export interface GraphInput {
  propositions: string[]
  rows: Row[]
  types: Pick<RelationType, 'code' | 'symbol'>[]
}

export interface Point { x: number, y: number }
export interface GraphNode extends Point {
  id: string
  refs: Ref[]
  shape: 'box' | 'plus' | 'solid' | 'hollow'
  label: string
  width: number
  height: number
}
export interface Link {
  row: string
  from: string
  to: string
  arrow: boolean
  bends: Point[]
}
export interface Diagram {
  nodes: GraphNode[]
  links: Link[]
  groups: string[][]
}

const shapes: Record<RelationType['symbol'], GraphNode['shape']> = {
  support: 'solid', attack: 'hollow', match: 'plus', joint: 'plus', identity: 'box',
}

// 合框、共用符号只改变图元。每一处引用仍可按原编号定位，不能从图的邻接关系重建参数。
function project({ propositions, rows, types }: GraphInput) {
  const definitions = new Map(types.map(type => [type.code, type.symbol]))
  const byId = new Map(rows.map(row => [row.id, row]))
  function symbol(row: Row) {
    const value = definitions.get(row.type)
    if (!value) throw new Error(`缺少 ${row.type} 的图示定义`)
    if (!Object.hasOwn(shapes, value)) throw new Error(`不支持 ${row.type} 的图示符号 ${value}`)
    return value
  }

  const identities = new dagre.graphlib.Graph()
  for (const id of propositions) identities.setNode(id, {})
  for (const row of rows) {
    if (symbol(row) !== 'identity') continue
    for (const arg of row.args.slice(1)) identities.setEdge(row.args[0].id, arg.id)
  }
  const nodes = new Map<string, GraphNode>()
  const anchors = new Map<string, string>()
  const links: Link[] = []
  const order = new Map(propositions.map((id, i) => [id, i]))
  for (const ids of dagre.graphlib.alg.components(identities)) {
    ids.sort((a, b) => order.get(a)! - order.get(b)!)
    const label = ids.join('/')
    nodes.set(ids[0], {
      id: ids[0], shape: 'box', label, refs: ids.map(id => ({ kind: 'P', id })),
      width: Math.max(60, label.length * 10 + 22), height: 36, x: 0, y: 0,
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

interface Block {
  nodes: GraphNode[]
  links: Link[]
  width: number
  height: number
}

function arrange(blocks: Block[]) {
  const gap = 30
  const column = 60 + gap
  const span = (block: Block) => Math.ceil((block.width + gap) / column)
  const area = blocks.reduce((sum, b) => sum + span(b) * column * (b.height + gap), 0)
  const count = Math.max(Math.round(Math.sqrt(area) / column), ...blocks.map(span))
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
    const x = start * column + (width * column - gap - block.width) / 2
    for (const point of [...block.nodes, ...block.links.flatMap(link => link.bends)]) {
      point.x += x
      point.y += y
    }
  }
}

/** 输入须为已校验的关系表，命题与关系编号分别以 P、R 开头。进度范围为 0 至 1。 */
export function layout(input: GraphInput, progress?: (fraction: number) => void): Diagram {
  const { nodes, links } = project(input)
  const graph = new dagre.graphlib.Graph({ multigraph: true })
  graph.setGraph({ ranksep: 25, nodesep: 30 })
  for (const node of nodes.values()) graph.setNode(node.id, node)
  links.forEach((link, i) => graph.setEdge(link.from, link.to, {}, String(i)))
  const groups: string[][] = []
  const blocks: Block[] = []
  const isolated: Block[] = []
  const parts = dagre.graphlib.alg.components(graph)
  progress?.(0.15)
  for (const ids of parts) {
    const members = ids.map(id => nodes.get(id)!)
    const [first] = members
    if (ids.length === 1) {
      first.x = first.width / 2
      first.y = first.height / 2
      const block = { nodes: members, links: [], width: first.width, height: first.height }
      if (first.refs.length === 1) {
        isolated.push(block)
        continue
      }
      blocks.push(block)
    } else {
      const subset = new Set(ids)
      const component = graph.filterNodes(id => subset.has(id))
      dagre.layout(component)
      const paths = component.edges().map(edge => {
        const link = links[Number(edge.name)]
        link.bends = component.edge(edge).points.slice(1, -1)
        return link
      })
      const { width, height } = component.graph()
      blocks.push({ nodes: members, links: paths, width: width!, height: height! })
    }
    groups.push(ids)
    progress?.(0.15 + 0.8 * (blocks.length + isolated.length) / parts.length)
  }
  arrange([...blocks, ...isolated])
  return { nodes: [...nodes.values()], links, groups }
}
