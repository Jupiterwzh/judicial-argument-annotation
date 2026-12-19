import type { Item } from './annotations'
import type { Label } from './api'
import type { PartialRow, Ref, RelationType, Row } from './relations'

type Args = PartialRow['args']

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
      if (arg.kind !== 'R') continue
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
  function available(id: string) {
    if (!byId.has(id)) return objects
    const blocked = new Set([id])
    for (const child of blocked) {
      for (const parent of parents.get(child) ?? []) blocked.add(parent.id)
    }
    return objects.filter(item => !blocked.has(item.id))
  }
  return { available, arrange }
}
