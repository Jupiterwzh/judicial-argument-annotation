import dagre from '@dagrejs/dagre'
import { project } from './projection'
import { arrange, incremental, type Block, type Previous } from './placement'
import type { Ref, RelationType, Row } from '../core/relations'

export interface GraphInput {
  aspect?: number
  propositions: string[]
  rows: Row[]
  types: Pick<RelationType, 'code' | 'symbol' | 'iconSvg'>[]
}

export interface Point {
  x: number
  y: number
}
export interface GraphNode extends Point {
  id: string
  refs: Ref[]
  shape: 'box' | 'plus' | 'solid' | 'hollow' | 'tag' | 'icon'
  iconUrl?: string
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

/** 输入须为已校验的关系表，命题与关系编号分别以 P、R 开头。进度范围为 0 至 1。 */
export function layout(
  input: GraphInput,
  progress?: (fraction: number) => void,
  previous?: Previous,
): Diagram {
  const { nodes, links } = project(input)
  const graph = new dagre.graphlib.Graph({ multigraph: true })
  for (const node of nodes.values()) graph.setNode(node.id, node)
  links.forEach((link, i) => graph.setEdge(link.from, link.to, {}, String(i)))
  const groups: string[][] = []
  const blocks: Block[] = []
  const isolated: Block[] = []
  const stable = previous?.diagram.nodes.length ? incremental(previous) : undefined
  const parts = dagre.graphlib.alg.components(graph)
  progress?.(0.15)
  for (const ids of parts) {
    const members = ids.map((id) => nodes.get(id)!)
    const [first] = members
    const paths = ids.flatMap((id) =>
      (graph.outEdges(id) || []).map((edge) => links[Number(edge.name)]),
    )
    if (stable?.reuse(members, paths)) {
      groups.push(ids)
      continue
    }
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
      const component = new dagre.graphlib.Graph({ multigraph: true })
      component.setGraph({ ranksep: 28, nodesep: 30 })
      for (const node of members) component.setNode(node.id, node)
      paths.forEach((link, i) => component.setEdge(link.from, link.to, {}, String(i)))
      dagre.layout(component)
      for (const edge of component.edges()) {
        const link = paths[Number(edge.name)]
        link.bends = component.edge(edge).points.slice(1, -1)
      }
      const { width, height } = component.graph()
      blocks.push({ nodes: members, links: paths, width: width!, height: height! })
    }
    groups.push(ids)
    progress?.(0.15 + (0.8 * (blocks.length + isolated.length)) / parts.length)
  }
  if (stable) stable.place(blocks, isolated, nodes)
  else arrange([...blocks, ...isolated], input.aspect)
  return { nodes: [...nodes.values()], links, groups }
}
