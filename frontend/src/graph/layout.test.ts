import { describe, expect, it } from 'vitest'
import { layout, type GraphInput } from './layout'
import { previewLayout } from './placement'
import { marqueeSelection, nodeTargets, portOffsets, route } from './geometry'
import { legend } from './projection'
import type { Row } from '../core/relations'

const types: GraphInput['types'] = [
  { code: 'S', symbol: 'support' },
  { code: 'A', symbol: 'attack' },
  { code: 'M', symbol: 'match' },
  { code: 'J', symbol: 'joint' },
  { code: 'I', symbol: 'identity' },
]

function input(count: number, ...expressions: string[]): GraphInput {
  const propositions = Array.from({ length: count }, (_, i) => 'P' + (i + 1))
  const rows = expressions.map((line, i): Row => {
    const [type, ...args] = line.split(' ')
    return {
      type,
      id: 'R' + (i + 1),
      args: args.map((id) => ({ kind: id.startsWith('P') ? 'P' : 'R', id })),
    }
  })
  return { propositions, rows, types }
}

describe('论证图', () => {
  it('内置关系保留各自的图例符号', () => {
    expect(types.map(legend)).toEqual(['●→', '○→', '⊕→', '─⊕─', 'P/P'])
  })

  it('配置的 SVG 在图例、预览和正式图中使用同一图片，并保留每种关系的连线方式', () => {
    const data = input(4, 'T P1 P2 P3', 'D R1 P4')
    const iconSvg =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 22 22"><circle cx="11" cy="11" r="10" fill="#fff" stroke="black"/><path d="M5 11H17" stroke="black"/></svg>'
    data.types = [
      { code: 'T', symbol: 'group', iconSvg },
      { code: 'D', symbol: 'directed', iconSvg },
    ]
    const src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(iconSvg)
    expect(data.types.map(legend)).toEqual([
      { before: '─', src, after: '─' },
      { before: '', src, after: '→' },
    ])
    const previous = { diagram: layout(input(4)), pins: new Map() }
    for (const graph of [previewLayout(data, previous), layout(data)]) {
      for (const id of ['R1', 'R2']) {
        expect(graph.nodes.find((n) => n.id === id)).toMatchObject({
          shape: 'icon',
          label: '',
          iconUrl: src,
          width: 22,
          height: 22,
        })
      }
      expect(graph.links.map((l) => l.from + (l.arrow ? '→' : '—') + l.to)).toEqual([
        'P1—R1',
        'P2—R1',
        'P3—R1',
        'R1—R2',
        'R2→P4',
      ])
    }
  })

  it('通用有向边和多元节点均以类型代号区分，预览与正式图共用方向和嵌套锚点', () => {
    const data = input(5, 'EX R2 P5', '集合 R3 P3 P4', 'REF P1 P2')
    data.types = [
      { code: 'EX', symbol: 'directed' },
      { code: '集合', symbol: 'group', iconSvg: null },
      { code: 'REF', symbol: 'directed' },
    ]
    expect(data.types.map(legend)).toEqual(['EX→', '─集合─', 'REF→'])
    const previous = { diagram: layout(input(5)), pins: new Map() }
    for (const graph of [previewLayout(data, previous), layout(data)]) {
      expect(graph.nodes.filter((n) => n.shape === 'tag').map((n) => n.label)).toEqual([
        'EX',
        '集合',
        'REF',
      ])
      expect(graph.links.map((l) => l.from + (l.arrow ? '→' : '—') + l.to)).toEqual([
        'R2—R1',
        'R1→P5',
        'R3—R2',
        'P3—R2',
        'P4—R2',
        'P1—R3',
        'R3→P2',
      ])
    }
  })

  it('通用关系标签按矩形边缘连线和框选，保留关系热区', () => {
    const data = input(2, 'REFERENCE P1 P2')
    data.types = [{ code: 'REFERENCE', symbol: 'directed' }]
    const { nodes, links } = layout(data)
    const node = nodes.find((n) => n.id === 'R1')!
    const parts = nodeTargets(node, portOffsets(nodes, links).get(node.id)!)
    const edge = { x: node.x, y: node.y - node.height / 2 }
    expect(marqueeSelection(parts, edge, edge, []).selection).toEqual([{ kind: 'R', id: 'R1' }])
    const outside = { x: edge.x, y: edge.y - 1 }
    expect(marqueeSelection(parts, outside, outside, []).selection).toEqual([])
    expect(route(node, { ...node, y: node.y - 100 }, []).split(' ')[0]).toBe(edge.x + ',' + edge.y)
  })

  it('预览复用正式投影，不改动正式坐标和手工位置，嵌套外层随内层重新连接', () => {
    const diagram = layout(input(6, 'J P1 P2', 'M R1 P3', 'S R2 P4'))
    const pins = new Map([['P6', { x: 182, y: 65 }]])
    const snapshot = structuredClone({ diagram, pins })
    const draft = input(6, 'J P1 P2', 'M P5 P3', 'S R2 P4')
    const view = previewLayout(draft, { diagram, pins })
    expect(view.links.map(({ bends: _, ...link }) => link)).toEqual(
      layout(draft).links.map(({ bends: _, ...link }) => link),
    )
    expect(view.nodes.find((node) => node.id === 'R2')?.shape).toBe('plus')
    for (const { id, x, y } of diagram.nodes) {
      expect(view.nodes.find((node) => node.id === id)).toMatchObject(pins.get(id) ?? { x, y })
    }
    expect({ diagram, pins }).toEqual(snapshot)
  })

  it('预览合框和拆框只调整受影响图元，新关系符号避开命题', () => {
    const diagram = layout(input(6))
    const pins = new Map()
    const merged = previewLayout(input(6, 'I P1 P2'), { diagram, pins })
    expect(merged.nodes.find((n) => n.id === 'P1')?.label).toBe('P1/P2')
    const split = previewLayout(input(6, 'S P2 P1'), { diagram: { ...merged, groups: [] }, pins })
    expect(split.nodes).toHaveLength(7)
    for (const a of split.nodes)
      for (const b of split.nodes) {
        if (a !== b)
          expect(
            Math.abs(a.x - b.x) >= (a.width + b.width) / 2 ||
              Math.abs(a.y - b.y) >= (a.height + b.height) / 2,
          ).toBe(true)
      }
  })

  it('框选命中普通命题边缘、区分合框热区，反向框选并集保留原顺序', () => {
    const { nodes } = layout(input(3, 'I P2 P3'))
    const [single, pair] = nodes.map((node) => nodeTargets(node, { x: 0, y: 0 }))
    const p = single[0].node
    const corner = { x: p.x + p.width / 2, y: p.y - p.height / 2 }
    const first = marqueeSelection(single, { x: corner.x + 4, y: corner.y - 2 }, corner, [])
    expect(first.selection.map((item) => item.id)).toEqual(['P1'])
    const { x, y } = pair[0].node
    const start = { x: x + 22, y: y + 8 },
      end = { x: x + 2, y: y - 8 }
    const next = marqueeSelection(pair, start, end, first.selection)
    expect(next.selection.map((item) => item.id)).toEqual(['P1', 'P3'])
    const both = marqueeSelection(pair, { x: x - 20, y }, start, next.selection)
    expect(both.selection.map((item) => item.id)).toEqual(['P1', 'P3', 'P2'])
  })

  it('框选按圆形关系符号求交，不计外接矩形空角和连接点，共用图元保留全部关系', () => {
    const { nodes } = layout(input(3, 'J P1 P2', 'M R1 P3'))
    const node = nodes.find((n) => n.id === 'R1')!
    const parts = nodeTargets(node, { x: 20, y: 0 })
    const { x, y } = node
    const corner = { x: x + node.width / 2, y: y + node.height / 2 }
    expect(marqueeSelection(parts, corner, { x: x + 20, y }, []).selection).toHaveLength(2)
    expect(marqueeSelection(parts, corner, { x: x + 20, y: y + 20 }, []).selection).toEqual([])
    expect(
      marqueeSelection(parts, { x: x + 15, y }, { x: x + 25, y: y + 3 }, []).selection,
    ).toEqual([])
  })

  it('合框内每个编号都有完整热区和独立连接点，同一关系保留在框上', () => {
    const { nodes, links } = layout(input(13, 'I P2 P13', 'I P2 P3'))
    const node = nodes.find((n) => n.id === 'P2')!
    const parts = nodeTargets(node, portOffsets(nodes, links).get(node.id)!)
    expect(parts.map((p) => p.refs.map((r) => r.id))).toEqual([['P2'], ['P3'], ['P13']])
    let edge = -node.width / 2
    for (const part of parts) {
      expect(part.node.refs.map((r) => r.id)).toEqual(['P2', 'P3', 'P13', 'R1', 'R2'])
      expect(part.x - part.width / 2).toBe(edge)
      expect(part.width).toBeGreaterThanOrEqual(part.id.length * 10 + 16)
      expect(Math.abs(part.port.x) + 10).toBeLessThan(part.width / 2)
      expect(part.port.y).toBeGreaterThan(node.height / 2)
      edge = part.x + part.width / 2
    }
    expect(edge).toBe(node.width / 2)
  })

  it('共用加号的组合和匹配保留在同一热区，普通节点保持原连接点', () => {
    const { nodes, links } = layout(input(3, 'J P1 P2', 'M R1 P3'))
    const ports = portOffsets(nodes, links)
    for (const node of nodes) {
      const parts = nodeTargets(node, ports.get(node.id)!)
      expect(parts).toHaveLength(1)
      expect(parts[0]).toMatchObject({ refs: node.refs, port: ports.get(node.id), x: 0 })
    }
    expect(nodes.find((n) => n.id === 'R1')!.refs.map((r) => r.id)).toEqual(['R1', 'R2'])
  })

  it('两个固定命题之间建立组合时，新图元避开手工位置', () => {
    const diagram = layout(input(2))
    const pins = new Map([
      ['P1', { x: 30, y: 18 }],
      ['P2', { x: 75, y: 75 }],
    ])
    const { nodes } = layout(input(2, 'J P1 P2'), undefined, { diagram, pins })
    const joint = nodes.find((n) => n.id === 'R1')!
    for (const pin of pins.values()) {
      expect(Math.abs(pin.x - joint.x) >= 41 || Math.abs(pin.y - joint.y) >= 29).toBe(true)
    }
  })

  it('支持符号的连接点避开反对箭头，孤立节点从右侧发起连线', () => {
    const { nodes, links } = layout(input(13, 'J P4 P5', 'M R1 P2', 'S R2 P6', 'A P11 R3'))
    const ports = portOffsets(nodes, links)
    expect(ports.get('P1')).toEqual({ x: 40, y: 0 })
    const support = nodes.find((n) => n.id === 'R3')!
    const attack = links.find((l) => l.to === 'R3' && l.arrow)!
    const end = attack.bends.at(-1) ?? nodes.find((n) => n.id === attack.from)!
    const dx = end.x - support.x,
      dy = end.y - support.y
    const { x, y } = ports.get('R3')!
    const distance =
      dx * x + dy * y > 0 ? Math.abs(dx * y - dy * x) / Math.hypot(dx, dy) : Math.hypot(x, y)
    expect(distance).toBeGreaterThan(14)
  })

  it('逐次建立、修改和移除嵌套关系时，保留独立图及其折线并避免遮挡节点', () => {
    const chain = ['J P4 P5', 'M R2 P2', 'S R3 P6', 'A P11 R4']
    const example = (...edits: string[]) => input(13, 'S P8 P9', ...edits)
    const original = layout(example())
    const reference = original.nodes.filter((n) => original.groups[0].includes(n.id))
    const pins = new Map([['P1', { x: 240.3, y: 52.7 }]])
    let diagram = original
    for (const edits of [
      chain.slice(0, 1),
      chain.slice(0, 2),
      chain.slice(0, 3),
      chain,
      [...chain.slice(0, 3), 'A P10 R4'],
      chain.slice(0, 2),
      [],
    ]) {
      diagram = layout(example(...edits), undefined, { diagram, pins })
      for (const { id, x, y } of reference)
        expect(diagram.nodes.find((n) => n.id === id)).toMatchObject({ x, y })
      expect(diagram.links.slice(0, 2)).toEqual(original.links)
      const nodes = diagram.nodes.map((n) => ({ ...n, ...pins.get(n.id) }))
      for (const a of nodes) {
        for (const b of nodes) {
          if (a === b) continue
          expect(
            Math.abs(a.x - b.x) >= (a.width + b.width) / 2 ||
              Math.abs(a.y - b.y) >= (a.height + b.height) / 2,
            a.id + ' / ' + b.id,
          ).toBe(true)
        }
      }
    }
  })

  it('劳务合同案保留两个独立图和孤立的 P1，组合匹配共用加号，支持从一般判断引出', () => {
    const { groups, nodes, links } = layout(
      input(
        13,
        'J P4 P5',
        'M R1 P2',
        'S R2 P6',
        'S P7 P8',
        'J P8 P6',
        'M R5 P3',
        'S R6 P9',
        'S P10 P12',
        'A P11 P10',
        'S P11 P13',
      ),
    )
    expect(groups).toHaveLength(2)
    expect(groups[0]).toEqual(expect.arrayContaining(['P2', 'P9']))
    expect(groups[1]).toEqual(expect.arrayContaining(['P10', 'P13']))
    expect(groups.flat()).not.toContain('P1')
    expect(nodes).toHaveLength(21)
    expect(nodes.find((n) => n.id === 'P1')?.label).toBe('P1')
    expect(nodes.find((n) => n.id === 'R1')?.refs.map((ref) => ref.id)).toEqual(['R1', 'R2'])
    expect(links).toHaveLength(18)
    expect(links.map((l) => l.from + (l.arrow ? '→' : '—') + l.to)).toEqual([
      'P4—R1',
      'P5—R1',
      'R1→P2',
      'P2—R3',
      'R3→P6',
      'P7—R4',
      'R4→P8',
      'P8—R5',
      'P6—R5',
      'R5→P3',
      'P3—R7',
      'R7→P9',
      'P10—R8',
      'R8→P12',
      'P11—R9',
      'R9→P10',
      'P11—R10',
      'R10→P13',
    ])
    for (const a of nodes) {
      for (const b of nodes) {
        if (a === b) continue
        expect(
          Math.abs(a.x - b.x) >= (a.width + b.width) / 2 ||
            Math.abs(a.y - b.y) >= (a.height + b.height) / 2,
        ).toBe(true)
      }
    }
  })

  it('同一关系传递合框，反对指向支持的实心圆，表顺序不影响引用', () => {
    const { nodes, links } = layout(input(5, 'A P5 R2', 'S P1 P2', 'I P5 P4', 'I P3 P4'))
    expect(nodes).toHaveLength(5)
    const box = nodes.find((n) => n.id === 'P3')!
    expect(box.label).toBe('P3/P4/P5')
    expect(box.refs.map((ref) => ref.id)).toEqual(['P3', 'P4', 'P5', 'R3', 'R4'])
    expect(nodes.find((n) => n.id === 'R1')?.shape).toBe('hollow')
    expect(nodes.find((n) => n.id === 'R2')?.shape).toBe('solid')
    expect(links[0]).toMatchObject({ from: 'P3', to: 'R1' })
    expect(links[1]).toMatchObject({ from: 'R1', to: 'R2', arrow: true })
  })

  it('多个匹配组合时增加独立加号，保留内层匹配的箭头', () => {
    const { nodes, links } = layout(input(5, 'M P1 P2', 'M P3 P4', 'J R1 R2', 'S R3 P5'))
    expect(nodes.filter((n) => n.shape === 'plus').map((n) => n.id)).toEqual(['R1', 'R2', 'R3'])
    expect(links.filter((l) => l.arrow).map((l) => l.to)).toEqual(['P2', 'P4', 'P5'])
    expect(links.filter((l) => l.to === 'R3').map((l) => l.from)).toEqual(['R1', 'R2'])
    expect(links.find((l) => l.to === 'R4')?.from).toBe('R3')
  })

  it('仅有同一关系也算独立图，按传入的图示定义解释新增类型', () => {
    const data = input(3, 'EQ P1 P2')
    data.types = [{ code: 'EQ', symbol: 'identity' }]
    expect(layout(data).groups).toEqual([['P1']])
    expect(layout(input(3)).groups).toEqual([])
    expect(() => layout(input(2, 'EQ P1 P2'))).toThrow('缺少 EQ 的图示定义')
    data.types = JSON.parse('[{"code":"EQ","symbol":"future"}]')
    expect(() => layout(data)).toThrow('不支持 EQ 的图示符号 future')
  })
})
