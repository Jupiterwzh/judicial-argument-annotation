import { request, type DocumentCopy, type Summary } from './api'
import { slotAt } from './arguments'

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
  reading: 'support' | 'attack' | 'joint' | 'match' | 'identity' | 'generic'
  template?: string | null
  symbol: 'support' | 'attack' | 'joint' | 'match' | 'identity' | 'directed' | 'group'
  iconSvg?: string | null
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

export type Edit =
  { action: 'add' | 'replace'; id: string; row: Row } | { action: 'delete'; id: string }
export type Write = 'draft' | 'submit' | 'withdraw'

export function expression(row: PartialRow, rows?: Row[]): string {
  const args = row.args.map((arg) => {
    if (!arg) return '…'
    const nested = arg.kind === 'R' && rows?.find((r) => r.id === arg.id)
    return nested ? expression(nested, rows) : arg.id
  })
  return `${row.type}(${args.join(',')})`
}

export function reading(row: Row, rows: Row[], types: RelationType[]): string {
  const relations = new Map(rows.map((r) => [r.id, r]))
  const definitions = new Map(types.map((t) => [t.code, t]))
  const inner = (arg: Ref) => (arg.kind === 'R' ? relations.get(arg.id) : undefined)
  const strategy = (r?: Row) => r && definitions.get(r.type)?.reading

  function argument(arg: Ref): string {
    const nested = inner(arg)
    return nested ? arg.id + '「' + explain(nested) + '」' : arg.id
  }

  function generic(r: Row, type: RelationType) {
    const args = r.args.map(argument)
    if (type.template) {
      return type.template.replace(/\{(name|args|0|1)\}/g, (_, key) => {
        if (key === 'name') return type.name
        if (key === 'args') return args.join('、')
        return args[Number(key)]
      })
    }
    const detail = type.ordered
      ? args.map((arg, i) => slotAt(type, i).name + ' ' + arg).join('，')
      : type.slots[0].name + ' ' + args.join('、')
    return type.name + '（' + detail + '）'
  }

  function members(r: Row) {
    const ids = r.args.map(argument)
    return ids.slice(0, -1).join('、') + ' 和 ' + ids.at(-1)
  }

  function premise(arg: Ref): string {
    const nested = inner(arg)
    if (!nested) return arg.id + ' '
    if (strategy(nested) === 'match') return explain(nested) + '，匹配结果'
    if (strategy(nested) === 'joint' && !definitions.get(nested.type)?.template)
      return joint(nested)
    return argument(arg) + ' '
  }

  function joint(r: Row): string {
    const matches = r.args.map(inner)
    if (matches.every((m) => strategy(m) === 'match')) {
      return matches.map((m) => explain(m!)).join('，') + '，这些匹配结果共同'
    }
    return members(r) + ' 共同'
  }

  function explain(r: Row): string {
    const [from, to] = r.args
    const type = definitions.get(r.type)
    if (!type) return expression(r)
    if (type.template) return generic(r, type)
    switch (type.reading) {
      case 'support':
        return premise(from) + '支持 ' + argument(to)
      case 'match':
        return premise(from) + '匹配 ' + argument(to)
      case 'attack': {
        const target = inner(to)
        return target && strategy(target) === 'support'
          ? argument(from) + ' 质疑「' + explain(target) + '」这条支持关系'
          : argument(from) + ' 反对 ' + argument(to)
      }
      case 'joint':
        return joint(r) + '成立，缺一不可'
      case 'identity':
        return members(r) + ' 表达同一判断'
      default:
        return generic(r, type)
    }
  }
  return explain(row)
}

const base = '/api/relations'
const path = (id: string) => base + '/' + encodeURIComponent(id)

// 旧实例只返回 symbol，且该字段同时指定读法。新契约下显式的 generic 不能由图示覆盖。
type LegacyType = Omit<RelationType, 'reading' | 'symbol'> & {
  symbol: Exclude<RelationType['reading'], 'generic'>
}
type WireCopy = Omit<RelationCopy, 'types'> & { types: (RelationType | LegacyType)[] }

function normalize(copy: WireCopy): RelationCopy {
  return {
    ...copy,
    types: copy.types.map((type) => ('reading' in type ? type : { ...type, reading: type.symbol })),
  }
}

function query<T>({ id, binding, version }: RelationCopy, name: string, data: object) {
  return request<T>(
    path(id) + '/' + name,
    'POST',
    JSON.stringify({ binding, version, ...data }),
    '',
    AbortSignal.timeout(15_000),
  )
}

export const relationApi = {
  list: () => request<Summary[]>(base, 'GET', undefined, '', AbortSignal.timeout(15_000)),
  load: (id: string) =>
    request<WireCopy>(path(id), 'GET', undefined, '', AbortSignal.timeout(15_000)).then(normalize),
  candidates: (doc: RelationCopy, rows: Row[], partial: PartialRow, position: number) =>
    query<Ref[]>(doc, 'candidates', { rows, partial, position }),
  preview: (doc: RelationCopy, rows: Row[], edit: Edit) =>
    query<Preview>(doc, 'preview', { rows, edit }),
  prepare({ id, binding, version }: RelationCopy, action: Write, rows: Row[], nextNumber: number) {
    const body = JSON.stringify(
      action === 'withdraw' ? { binding, version } : { binding, version, rows, nextNumber },
    )
    const key = crypto.randomUUID()
    return () =>
      request<WireCopy>(
        path(id) + '/' + action,
        action === 'draft' ? 'PUT' : 'POST',
        body,
        key,
        AbortSignal.timeout(15_000),
      ).then(normalize)
  },
}
