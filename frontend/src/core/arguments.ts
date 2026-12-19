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
  const children = new Map(rows.map(row => [row.id, row.args]))
  const ids = new Set<string>()
  const pending = roots.slice()
  while (pending.length) {
    const item = pending.pop()
    if (!item || ids.has(item.id)) continue
    ids.add(item.id)
    if (item.kind === 'R') pending.push(...children.get(item.id) ?? [])
  }
  return ids
}

// 本地只推断可用位置。重复、同址冲突及上层关系的有效性仍由预览判定。
export function argumentRules(labels: Label[], propositions: Item[], rows: Row[]) {
  const categories = new Map(labels.map(l => [l.code, l.individual]))
  const individual = new Map(propositions.map(p => [p.id, categories.get(p.label)]))
  const byId = new Map(rows.map(row => [row.id, row]))
  const parents = new Map<string, Ref[]>()
  for (const row of rows) {
    for (const arg of row.args) {
      if (!parents.has(arg.id)) parents.set(arg.id, [])
      parents.get(arg.id)!.push({ kind: 'R', id: row.id })
    }
  }
  const objects: Ref[] = [
    ...propositions.map(({ id }) => ({ kind: 'P' as const, id })),
    ...rows.map(({ id }) => ({ kind: 'R' as const, id })),
  ]

  function accepts(type: RelationType, arg: Ref, i: number) {
    const slot = slotAt(type, i)
    const matches = (p: Ref) => p.kind === 'P' && (slot.individual === null || individual.get(p.id) === slot.individual)
    if (arg.kind === 'P') return slot.proposition && matches(arg)
    const inner = byId.get(arg.id)
    return inner && slot.relations.includes(inner.type) && (slot.individual === null || inner.args.every(matches))
  }

  function arrange(type: RelationType, input: Args) {
    const args = input.slice()
    const filled = args.filter((a): a is Ref => !!a)
    if (filled.length > (type.max ?? Infinity) || new Set(filled.map(a => a.id)).size !== filled.length) return
    if (type.homogeneous && filled.some(a => a.kind !== filled[0].kind)) return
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
    if (filled.every(item => place(item, new Set()))) return next
  }

  // 先在所有可用类型中配对，再按第一个可行方向排布。共用图元的首项不代表用户选择。
  function connection(types: RelationType[], input: Args, groups: Ref[][]) {
    const ends = groups.map((group, i) => ({ group, options: input[i] ? [input[i]] : group }))
      .filter(end => end.options.length)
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
          order ??= args.map(arg => arg === a ? 0 : arg === b ? 1 : -1)
          applicable.add(type)
          usable[0].add(a)
          usable[1].add(b)
        }
      }
    }
    if (!order) return
    const args = order.map(i => usable[i]?.size === 1 ? [...usable[i]][0] : null)
    return { args, groups: order.map(i => ends[i]?.group ?? []), types: [...applicable] }
  }

  function sameBox(item: Ref, types: RelationType[]) {
    if (item.kind !== 'P' || !parents.has(item.id)) return [item]
    const identities = new Set(types.filter(t => t.symbol === 'identity').map(t => t.code))
    const ids = new Set([item.id])
    const shared = new Map<string, Ref>()
    for (const id of ids) {
      for (const ref of parents.get(id) ?? []) {
        const row = byId.get(ref.id)!
        if (shared.has(ref.id) || !identities.has(row.type)) continue
        shared.set(ref.id, ref)
        for (const arg of row.args) ids.add(arg.id)
      }
    }
    return shared.size ? [...objects.filter(p => ids.has(p.id)), ...shared.values()] : [item]
  }

  function available(id: string) {
    if (!byId.has(id)) return objects
    const blocked = new Set([id])
    for (const child of blocked) {
      for (const parent of parents.get(child) ?? []) blocked.add(parent.id)
    }
    return objects.filter(item => !blocked.has(item.id))
  }
  return { available, arrange, connection, sameBox }
}
