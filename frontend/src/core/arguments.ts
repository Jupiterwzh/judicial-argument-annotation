import type { Item } from './annotations'
import type { Label } from './api'
import type { PartialRow, Ref, RelationType, Row } from './relations'

type Args = PartialRow['args']

export interface EndpointOptions {
  from?: Ref[]
  to?: Ref[]
}

export function slotAt(type: RelationType, position: number) {
  return type.slots[Math.min(position, type.slots.length - 1)]
}

export function descendants(rows: Row[], roots: Args) {
  const children = new Map(rows.map((row) => [row.id, row.args]))
  const ids = new Set<string>()
  const pending = roots.slice()
  while (pending.length) {
    const item = pending.pop()
    if (!item || ids.has(item.id)) continue
    ids.add(item.id)
    if (item.kind === 'R') pending.push(...(children.get(item.id) ?? []))
  }
  return ids
}

export function argumentRules(
  labels: Label[],
  propositions: Item[],
  rows: Row[],
  types: RelationType[],
) {
  const categories = new Map(labels.map((l) => [l.code, l.individual]))
  const individual = new Map(propositions.map((p) => [p.id, categories.get(p.label)]))
  const byId = new Map(rows.map((row) => [row.id, row]))
  // 已校验的表中没有结构相同的两条关系，直接引用的编号即可识别同址。
  const site = (args: Ref[]) =>
    args
      .map((arg) => arg.id)
      .sort()
      .join(',')
  const sites = new Map(rows.map((row) => [site(row.args), row.id]))
  function occupied(args: Ref[], id?: string) {
    const owner = sites.get(site(args))
    return owner !== undefined && owner !== id
  }
  function unchanged(row: PartialRow, type: RelationType) {
    const original = byId.get(row.id)
    if (original?.type !== row.type || original.args.length !== row.args.length) return false
    return type.ordered
      ? row.args.every((arg, i) => arg?.id === original.args[i].id)
      : !row.args.includes(null) && sites.get(site(row.args as Ref[])) === row.id
  }
  type Slot = RelationType['slots'][number]
  const parents = new Map<string, { id: string; slot: Slot }[]>()
  for (const row of rows) {
    const type = types.find((t) => t.code === row.type)
    if (!type) continue
    for (const [i, arg] of row.args.entries()) {
      if (arg.kind !== 'R') continue
      if (!parents.has(arg.id)) parents.set(arg.id, [])
      parents.get(arg.id)!.push({ id: row.id, slot: slotAt(type, i) })
    }
  }
  const objects: Ref[] = [
    ...propositions.map(({ id }) => ({ kind: 'P' as const, id })),
    ...rows.map(({ id }) => ({ kind: 'R' as const, id })),
  ]

  function matches(slot: Slot, p: Ref) {
    return p.kind === 'P' && (slot.individual === null || individual.get(p.id) === slot.individual)
  }

  function accepts(type: RelationType, arg: Ref, i: number) {
    const slot = slotAt(type, i)
    if (arg.kind === 'P') return individual.has(arg.id) && slot.proposition && matches(slot, arg)
    const inner = byId.get(arg.id)
    return (
      inner &&
      slot.relations.includes(inner.type) &&
      (slot.individual === null || inner.args.every((p) => matches(slot, p)))
    )
  }

  function placeArgs(type: RelationType, input: Args) {
    const args = input.slice()
    const filled = args.filter((a): a is Ref => !!a)
    if (
      filled.length > (type.max ?? Infinity) ||
      new Set(filled.map((a) => a.id)).size !== filled.length
    )
      return
    if (type.homogeneous && filled.some((a) => a.kind !== filled[0].kind)) return
    if (type.max && args.length > type.max) args.splice(0, args.length, ...filled)
    while (args.length < type.min) args.push(null)
    if (args.every((a, i) => !a || accepts(type, a, i))) return args
    if (!type.ordered) return

    // 有向参数按位置匹配，优先保留原顺序。仅在别无可用位置时移动已放好的参数。
    const next: Args = args.map(() => null)
    function place(item: Ref, visited: Set<number>): boolean {
      for (const occupied of [false, true]) {
        for (let i = 0; i < next.length; i++) {
          const other = next[i]
          if (!!other !== occupied || visited.has(i) || !accepts(type, item, i)) continue
          visited.add(i)
          if (other && !place(other, visited)) continue
          next[i] = item
          return true
        }
      }
      return false
    }
    if (filled.every((item) => place(item, new Set()))) return next
  }

  const pools = new Map<RelationType['slots'][number], Ref[]>()
  function pool(type: RelationType, i: number) {
    const slot = slotAt(type, i)
    if (!pools.has(slot))
      pools.set(
        slot,
        objects.filter((item) => accepts(type, item, i)),
      )
    return pools.get(slot)!
  }

  function arrange(type: RelationType, input: Args, id?: string, extend = false) {
    const args = placeArgs(type, input)
    if (!args) return
    const filled = args.filter((item): item is Ref => !!item)
    // 引用槽只约束直接子关系的类型和成员，更外层的直接参数没有变化。
    const references = (id && parents.get(id)) || []
    if (references.some(({ slot }) => !slot.relations.includes(type.code))) return
    const allowed = (item: Ref) =>
      references.every(({ slot }) => slot.individual === null || matches(slot, item))
    if (references.length && !filled.every(allowed)) return
    if (filled.length === args.length) {
      if (!occupied(filled, id)) return args
      // 显式添加成员时，已占用的集合仍可能是更大组合的真子集。
      if (!extend || args.length >= (type.max ?? Infinity)) return
      args.push(null)
    }
    const excluded = blocked(id)
    const used = new Set(filled.map((item) => item.id))
    const complete = (position: number, start: number): boolean => {
      while (position < args.length && args[position]) position++
      if (position >= args.length) {
        if (!occupied(filled, id)) return true
        if (position >= (type.max ?? Infinity)) return false
      }
      const options = pool(type, position)
      for (let i = start; i < options.length; i++) {
        const item = options[i]
        if (
          excluded.has(item.id) ||
          used.has(item.id) ||
          !allowed(item) ||
          (type.homogeneous && filled.length && filled[0].kind !== item.kind)
        )
          continue
        used.add(item.id)
        filled.push(item)
        if (complete(position + 1, type.ordered ? 0 : i + 1)) return true
        filled.pop()
        used.delete(item.id)
      }
      return false
    }
    if (complete(0, 0)) return args
  }

  // 按槽位缩小查找范围，只为当前图中有另一个可用落点的对象显示连接点。
  function ports(types: RelationType[], groups: Ref[][]) {
    const area = new Map(groups.flatMap((group) => group.map((item) => [item.id, group] as const)))
    const result = new Set<string>()
    for (const type of types) {
      const slots = Array.from({ length: type.min }, (_, i) =>
        pool(type, i).filter((item) => area.has(item.id)),
      )
      for (const [i, sources] of slots.entries()) {
        for (const source of sources) {
          if (result.has(source.id)) continue
          const usable = slots.some(
            (targets, j) =>
              i !== j &&
              targets.some(
                (target) =>
                  area.get(source.id) !== area.get(target.id) && arrange(type, [source, target]),
              ),
          )
          if (usable) result.add(source.id)
        }
      }
    }
    return result
  }

  // 先在所有可用类型中配对，再按第一个可行方向排布。共用图元的首项不代表用户选择。
  function connection(types: RelationType[], input: Args, groups: Ref[][]) {
    const ends = groups
      .map((group, i) => ({ group, options: input[i] ? [input[i]] : group }))
      .filter((end) => end.options.length)
    if (ends.length !== 2) return
    const [from, to] = ends
    const usable = [new Set<Ref>(), new Set<Ref>()]
    const applicable = new Set<RelationType>()
    let order: number[] | undefined
    for (const type of types) {
      for (const a of from.options) {
        for (const b of to.options) {
          const args = arrange(type, [a, b])
          if (!args) continue
          order ??= args.map((arg) => (arg === a ? 0 : arg === b ? 1 : -1))
          applicable.add(type)
          usable[0].add(a)
          usable[1].add(b)
        }
      }
    }
    if (!order) return
    const args = order.map((i) => (usable[i]?.size === 1 ? [...usable[i]][0] : null))
    return { args, groups: order.map((i) => ends[i]?.group ?? []), types: [...applicable] }
  }

  let previousId: string | undefined
  let excluded = new Set<string>()
  function blocked(id?: string) {
    if (id === previousId) return excluded
    previousId = id
    excluded = new Set(id && byId.has(id) ? [id] : [])
    for (const child of excluded) {
      for (const parent of parents.get(child) ?? []) excluded.add(parent.id)
    }
    return excluded
  }
  function available(id?: string) {
    const skip = blocked(id)
    return objects.filter((item) => !skip.has(item.id))
  }
  return { available, arrange, connection, ports, occupied, unchanged }
}
