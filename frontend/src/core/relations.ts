import { request, type DocumentCopy, type Summary } from './api'

export interface Ref {
  kind: 'P' | 'R'
  id: string
}

export interface Row {
  id: string
  type: string
  args: Ref[]
}

export interface RelationType {
  code: string
  name: string
  description: string
  min: number
  max: number | null
  ordered: boolean
  homogeneous?: boolean
  symbol: 'support' | 'attack' | 'joint' | 'match' | 'identity'
  slots: {
    name: string
    proposition: boolean
    individual: boolean | null
    relations: string[]
  }[]
}

export interface RelationTable {
  rows: Row[]
  roles: Record<string, string>
}

export interface RelationCopy extends DocumentCopy, RelationTable {
  nextNumber: number
  types: RelationType[]
  guideVersion: string
  labelVersion: string
}

export interface PartialRow extends Omit<Row, 'args'> {
  args: (Ref | null)[]
}

export interface Preview extends RelationTable {
  cascaded: string[]
  review: string[]
}

export type Edit = { action: 'add' | 'replace', id: string, row: Row } | { action: 'delete', id: string }
export type Write = 'draft' | 'submit' | 'withdraw'

export function expression(row: PartialRow, rows?: Row[]): string {
  const args = row.args.map(arg => {
    if (!arg) return '…'
    const nested = arg.kind === 'R' && rows?.find(r => r.id === arg.id)
    return nested ? expression(nested, rows) : arg.id
  })
  return `${row.type}(${args.join(',')})`
}

export function reading(row: Row, rows: Row[], types: RelationType[]): string {
  const relations = new Map(rows.map(r => [r.id, r]))
  const definitions = new Map(types.map(t => [t.code, t]))
  const inner = (arg: Ref) => arg.kind === 'R' ? relations.get(arg.id) : undefined
  const symbol = (r?: Row) => r && definitions.get(r.type)?.symbol

  function members(r: Row) {
    const ids = r.args.map(a => a.id)
    return ids.slice(0, -1).join('、') + ' 和 ' + ids.at(-1)
  }

  function premise(arg: Ref): string {
    const nested = inner(arg)
    if (!nested) return arg.id + ' '
    if (symbol(nested) === 'match') return explain(nested) + '，匹配结果'
    if (symbol(nested) === 'joint') return joint(nested)
    return nested.id + ' '
  }

  function joint(r: Row): string {
    const matches = r.args.map(inner)
    if (matches.every(m => symbol(m) === 'match')) {
      return matches.map(m => explain(m!)).join('，') + '，这些匹配结果共同'
    }
    return members(r) + ' 共同'
  }

  function explain(r: Row): string {
    const [from, to] = r.args
    switch (symbol(r)) {
      case 'support': return premise(from) + '支持 ' + to.id
      case 'match': return premise(from) + '匹配 ' + to.id
      case 'attack': {
        const target = inner(to)
        return target && symbol(target) === 'support'
          ? from.id + ' 质疑「' + explain(target) + '」这条支持关系'
          : from.id + ' 反对 ' + to.id
      }
      case 'joint': return joint(r) + '成立，缺一不可'
      case 'identity': return members(r) + ' 表达同一判断'
      default: return members(r) + ' 构成' + (definitions.get(r.type)?.name ?? r.type) + '关系'
    }
  }
  return explain(row)
}

const base = '/api/relations'
const path = (id: string) => base + '/' + encodeURIComponent(id)

function query<T>({ id, binding, version }: RelationCopy, name: string, data: object) {
  return request<T>(path(id) + '/' + name, 'POST', JSON.stringify({ binding, version, ...data }),
    '', AbortSignal.timeout(15_000))
}

export const relationApi = {
  list: () => request<Summary[]>(base, 'GET', undefined, '', AbortSignal.timeout(15_000)),
  load: (id: string) => request<RelationCopy>(path(id), 'GET', undefined, '', AbortSignal.timeout(15_000)),
  candidates: (doc: RelationCopy, rows: Row[], partial: PartialRow, position: number) =>
    query<Ref[]>(doc, 'candidates', { rows, partial, position }),
  preview: (doc: RelationCopy, rows: Row[], edit: Edit) =>
    query<Preview>(doc, 'preview', { rows, edit }),
  prepare({ id, binding, version }: RelationCopy, action: Write, rows: Row[], nextNumber: number) {
    const body = JSON.stringify(action === 'withdraw' ? { binding, version } : { binding, version, rows, nextNumber })
    const key = crypto.randomUUID()
    return () => request<RelationCopy>(path(id) + '/' + action, action === 'draft' ? 'PUT' : 'POST',
      body, key, AbortSignal.timeout(15_000))
  },
}
