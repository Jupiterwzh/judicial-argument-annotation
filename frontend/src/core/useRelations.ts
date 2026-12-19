import { computed, reactive, ref, shallowRef } from 'vue'
import { ApiError, type Issue, type Summary } from './api'
import { describe } from './annotations'
import { argumentRules, descendants, type EndpointOptions } from './arguments'
import { relationApi, type Edit, type PartialRow, type Preview, type Ref,
  type RelationCopy, type RelationTable, type RelationType, type Row, type Write } from './relations'

type Snapshot = RelationTable & { nextNumber: number }
type PendingEdit = { action: Edit['action'], partial: PartialRow, groups?: Ref[][], unresolved?: RelationType[] }
type PendingWrite = { action: Write, snapshot: Snapshot, execute: () => Promise<RelationCopy> }
export type RelationWorkbench = ReturnType<typeof useRelations>

function message(error: unknown) {
  if (error instanceof ApiError) return error.message
  if (error instanceof Error && error.name === 'TimeoutError') return '请求超时，请稍后重试。'
  if (error instanceof SyntaxError) return '无法解析服务器响应，请稍后重试。'
  return '请求未完成，请检查连接后重试。'
}

export function useRelations() {
  const documents = shallowRef<Summary[]>([])
  const doc = shallowRef<RelationCopy>()
  const table = shallowRef<Snapshot>({ rows: [], roles: {}, nextNumber: 1 })
  const saved = shallowRef(table.value)
  const past = shallowRef<Snapshot[]>([])
  const future = shallowRef<Snapshot[]>([])
  const selected = shallowRef<Ref | null>(null)
  const active = computed(() => table.value.rows.find(row => row.id === selected.value?.id))
  const edit = shallowRef<PendingEdit>()
  const deleting = computed(() => edit.value?.action === 'delete')
  const position = ref(-1)
  const flexible = ref(false)
  const preview = shallowRef<Preview>()
  const candidates = shallowRef<Ref[][]>([])
  const checking = ref(false)
  const diagnostics = shallowRef<Issue[]>([])
  const operation = ref<'load' | Write>()
  const uncertain = shallowRef<PendingWrite>()
  const error = ref('')
  const conflict = ref(false)
  const labels = computed(() => doc.value?.labels ?? [])
  const items = computed(() => describe(doc.value?.items ?? [], labels.value))
  const propositions = computed(() => items.value.filter(p => p.number !== null))
  const rules = computed(() => argumentRules(labels.value, propositions.value, table.value.rows))
  const type = computed(() => doc.value?.types.find(t => t.code === edit.value?.partial.type))
  const applicable = (args: PartialRow['args'], id?: string, extend = false) =>
    doc.value?.types.filter(t => rules.value.arrange(t, args, id, extend)) ?? []
  const canCreate = computed(() => !!doc.value?.types.some(t => rules.value.arrange(t, [])))
  function canAppend(row: PartialRow) {
    const definition = doc.value?.types.find(t => t.code === row.type)
    return !!definition && !row.args.includes(null) && row.args.length < (definition.max ?? Infinity) &&
      !!rules.value.arrange(definition, [...row.args, null], row.id)
  }
  function withoutArgument(index: number) {
    const pending = edit.value
    if (!pending || !type.value) return
    const { id, args } = pending.partial
    const next = args.slice()
    next.splice(index, 1)
    if (next.length >= type.value.min && (next.includes(null) || !rules.value.occupied(next as Ref[], id))) return next
    if (args[index]) return args.map((arg, i) => i === index ? null : arg)
  }
  function ports(groups: Ref[][]) {
    return rules.value.ports(doc.value!.types, groups)
  }
  function canConnect(from: Ref[], to: Ref[]) {
    return doc.value!.types.some(t => from.some(a => to.some(b => rules.value.arrange(t, [a, b]))))
  }
  const canPickPair = computed(() => {
    const from = selected.value
    return from?.kind === 'P' && propositions.value.some(p => canConnect([from], [{ kind: 'P', id: p.id }]))
  })
  const alternatives = computed(() => {
    const pending = edit.value
    if (!pending?.unresolved) return applicable(pending?.partial.args ?? [], pending?.partial.id)
    return rules.value.connection(doc.value!.types, pending.partial.args, pending.groups!)!.types
  })
  const endpointChoices = computed(() => {
    const pending = edit.value
    if (!pending?.groups) return []
    const { groups, partial, unresolved } = pending
    return groups.map((group, i) => group.length < 2 ? [] : group.filter(item => {
      const next = partial.args.slice()
      next[i] = item
      return unresolved ? !!rules.value.connection(unresolved, next, groups) : applicable(next).length > 0
    }))
  })
  const outerTypes = computed(() => selected.value ? applicable([selected.value]) : [])
  const reversible = computed(() => {
    const args = edit.value?.partial.args
    if (edit.value?.unresolved || !type.value?.ordered || args?.length !== 2) return false
    const reverse = args.slice().reverse()
    return rules.value.arrange(type.value, reverse, edit.value?.partial.id)?.every((arg, i) => arg === reverse[i])
  })
  const related = computed(() => descendants(table.value.rows, edit.value?.partial.args ?? [selected.value]))
  const choices = computed(() => {
    const i = position.value
    if (i < 0 || !edit.value || !type.value || locked.value) return
    if (edit.value.unresolved && !edit.value.partial.args[i]) return endpointChoices.value[i]
    const { id, args } = edit.value.partial
    const pool = !flexible.value && candidates.value[i] || rules.value.available(id)
    return pool.filter(item => {
      const next = args.slice()
      next[i] = item
      if (edit.value?.unresolved) return !!rules.value.connection(edit.value.unresolved, next, edit.value.groups!)
      if (flexible.value) return applicable(next, id, !args[i]).length > 0
      return rules.value.arrange(type.value!, next, id, !args[i])?.[i]?.id === item.id
    })
  })
  const dirty = computed(() => saved.value !== table.value)
  const locked = computed(() => !doc.value || doc.value.submitted || conflict.value ||
    (operation.value && operation.value !== 'draft') || !!uncertain.value)
  const canUndo = computed(() => !locked.value && !edit.value && !!past.value.length)
  const canRedo = computed(() => !locked.value && !edit.value && !!future.value.length)
  const status = computed(() => {
    if (deleting.value && checking.value) return '检查删除影响中'
    if (operation.value) return { load: '加载中', draft: '保存中', submit: '提交中', withdraw: '撤回中' }[operation.value]
    if (uncertain.value) return '待核实'
    if (error.value) return '操作失败'
    if (doc.value?.submitted) return '已提交'
    return dirty.value ? '未保存' : '已保存'
  })
  let instance = 0
  let revision = 0

  function invalidate() {
    revision++
    checking.value = false
    candidates.value = []
    diagnostics.value = []
    preview.value = undefined
  }

  function reset(copy?: RelationCopy) {
    invalidate()
    instance++
    doc.value = copy
    table.value = saved.value = copy ? { rows: copy.rows, roles: copy.roles, nextNumber: copy.nextNumber }
      : { rows: [], roles: {}, nextNumber: 1 }
    conflict.value = false
    uncertain.value = undefined
    edit.value = undefined
    position.value = -1
    selected.value = null
    past.value = []
    future.value = []
    operation.value = undefined
    error.value = ''
  }

  // 即使用户已经改选，撤权仍针对整个打开实例，版本冲突仍针对同一份基线。
  function obsolete(e: unknown, origin: number, baseline?: RelationCopy) {
    if (origin !== instance) return true
    if (e instanceof ApiError && e.status === 403) {
      reset()
      documents.value = []
      error.value = e.message
      return true
    }
    if (baseline !== doc.value || conflict.value) return true
    if (e instanceof ApiError && e.status === 409) {
      if (deleting.value) cancel()
      else invalidate()
      conflict.value = true
      error.value = e.message
      uncertain.value = undefined
      return true
    }
    return false
  }

  async function load(id?: string) {
    if (operation.value || uncertain.value) return
    const origin = ++instance
    invalidate()
    operation.value = 'load'
    error.value = ''
    try {
      if (!id) {
        documents.value = await relationApi.list()
        id = documents.value[0]?.id
      }
      if (id) reset(await relationApi.load(id))
    } catch (e) {
      if (!obsolete(e, origin, doc.value)) error.value = message(e)
    } finally {
      operation.value = undefined
      if (edit.value) refresh()
    }
  }

  function select(target: Ref | null) {
    if (deleting.value) cancel()
    selected.value = target
  }

  function refresh() {
    invalidate()
    const current = doc.value
    const pending = edit.value
    if (!current || !pending || locked.value || operation.value) return
    const { action, partial } = pending
    const { rows } = table.value
    const origin = instance
    const token = revision
    const { id, args } = partial
    const ready = action === 'delete' || args.every(Boolean)
    checking.value = true

    async function run<T>(request: Promise<T>, accept: (result: T) => void) {
      try {
        const result = await request
        if (token === revision) accept(result)
      } catch (e) {
        if (obsolete(e, origin, current) || token !== revision) return
        if (action === 'delete') {
          cancel()
          error.value = '未能删除 ' + id + '。' + message(e)
          if (e instanceof ApiError) diagnostics.value = e.issues
          return
        }
        const issues = e instanceof ApiError && e.issues.length ? e.issues : [{ message: message(e) }]
        const combined = diagnostics.value.slice()
        for (const issue of issues) {
          if (!combined.some(d => d.id === issue.id && d.message === issue.message)) combined.push(issue)
        }
        diagnostics.value = combined
      }
    }

    const checks = []
    if (action !== 'delete') {
      args.forEach((_, i) => {
        checks.push(run(relationApi.candidates(current, rows, partial, i), result => {
          const choices = candidates.value.slice()
          choices[i] = result
          candidates.value = choices
        }))
      })
    }
    if (ready) {
      const change: Edit = action === 'delete' ? { action, id } : { action, id, row: partial as Row }
      checks.push(run(relationApi.preview(current, rows, change), result => { preview.value = result }))
    }
    Promise.all(checks).then(() => {
      if (token !== revision) return
      checking.value = false
      const result = preview.value
      if (action === 'delete' && result && !result.cascaded.length && !result.review.length) apply()
    })
  }

  function start(action: Edit['action'], args: Ref[] = [], row?: Row, code?: string) {
    if (locked.value || edit.value || (action !== 'add' && !row)) return
    if (action === 'delete') {
      row = table.value.rows.find(item => item.id === row?.id)
      if (operation.value || !row) return
      error.value = ''
    }
    const first = doc.value!.types.find(t => t.code === (row?.type ?? code)) ?? applicable(args)[0]
    if (!first) return
    const partial = row ?? { id: 'R' + table.value.nextNumber, type: first.code, args }
    const arranged = row?.args ?? rules.value.arrange(first, args)
    if (!arranged) return
    flexible.value = !row && !code && args.length < first.min
    edit.value = { action, partial: { ...partial, args: arranged } }
    targetPosition(arranged.indexOf(null))
    refresh()
  }

  function targetPosition(index: number) {
    position.value = index
  }

  function openConnection(types: RelationType[], input: PartialRow['args'], groups: Ref[][]) {
    const result = rules.value.connection(types, input, groups)
    if (!result) return
    const { args } = result
    const unresolved = args.some((arg, i) => !arg && result.groups[i].length) ? result.types : undefined
    const partial = { id: 'R' + table.value.nextNumber, type: result.types[0].code, args }
    flexible.value = false
    edit.value = { action: 'add', partial, groups: result.groups, unresolved }
    targetPosition(args.indexOf(null))
    refresh()
  }

  function connect(from: Ref, to: Ref, options: EndpointOptions = {}) {
    if (locked.value || edit.value) return
    const types = doc.value!.types
    const groups = [options.from ?? [from], options.to ?? [to]]
    const args = [from, to].map((hit, i) => hit.kind === 'P' || groups[i].length === 1 ? hit : null)
    openConnection(types, args, groups)
  }

  function chooseEndpoint(index: number, item: Ref) {
    const pending = edit.value
    if (locked.value || !pending?.groups || !endpointChoices.value[index]?.some(c => c.id === item.id)) return
    const next = pending.partial.args.slice()
    next[index] = item
    if (pending.unresolved) return openConnection(pending.unresolved, next, pending.groups)
    const types = applicable(next)
    const target = types.find(t => t.code === pending.partial.type) ?? types[0]
    update(target.code, rules.value.arrange(target, next)!)
  }

  function pick(item: Ref) {
    const pending = edit.value
    const previous = selected.value
    if (!pending || locked.value) {
      if (previous?.kind === 'P' && item.kind === 'P' && !locked.value) {
        if (previous.id === item.id) return select(null)
        select(item)
        connect(previous, item)
        return
      }
      select(item)
      return
    }
    const index = position.value
    if (index < 0 || !type.value) return select(item)
    if (!choices.value?.some(c => c.id === item.id)) return
    const next = pending.partial.args.slice()
    next[index] = item
    if (pending.unresolved) {
      if (!pending.partial.args[index]) return chooseEndpoint(index, item)
      const groups = pending.groups!.slice()
      groups[index] = [item]
      return openConnection(pending.unresolved, next, groups)
    }
    const extend = !pending.partial.args[index]
    const target = flexible.value ? applicable(next, pending.partial.id, extend)[0] : type.value
    const args = rules.value.arrange(target, next, pending.partial.id, extend)!
    select(item)
    flexible.value = flexible.value && args.includes(null)
    update(target.code, args)
  }

  function update(type: string, args: (Ref | null)[]) {
    if (locked.value || !edit.value || deleting.value) return
    const previous = edit.value.groups
    const groups = previous && args.map(arg => previous.find(group => group.some(c => c.id === arg?.id)) ?? [])
    edit.value = { action: edit.value.action, partial: { id: edit.value.partial.id, type, args }, groups }
    targetPosition(args.indexOf(null))
    refresh()
  }

  function changeType(code: string) {
    const next = doc.value?.types.find(t => t.code === code)
    if (!edit.value || !next || locked.value) return
    if (edit.value.unresolved) return openConnection([next], edit.value.partial.args, edit.value.groups!)
    const args = rules.value.arrange(next, edit.value.partial.args, edit.value.partial.id)
    if (!args) return
    flexible.value = false
    update(code, args)
  }

  function setArgs(args: (Ref | null)[]) {
    if (!type.value || args.length < type.value.min || args.length > (type.value.max ?? Infinity)) return
    flexible.value = false
    update(type.value.code, args)
  }

  function cancel() {
    if (edit.value && !deleting.value && selected.value?.kind === 'P') {
      select(edit.value.action === 'add' ? null : { kind: 'R', id: edit.value.partial.id })
    }
    invalidate()
    edit.value = undefined
    targetPosition(-1)
  }

  function apply() {
    if (!preview.value || !edit.value || locked.value || operation.value || checking.value || diagnostics.value.length) return
    const { action, partial } = edit.value
    const { rows, roles } = preview.value
    past.value = [...past.value, table.value]
    future.value = []
    table.value = { rows, roles, nextNumber: table.value.nextNumber + Number(action === 'add') }
    cancel()
    if (action !== 'delete') select({ kind: 'R', id: partial.id })
    else if (selected.value?.kind === 'R' && !rows.some(row => row.id === selected.value?.id)) select(null)
  }

  function history(redo: boolean) {
    if (!(redo ? canRedo : canUndo).value) return
    const [from, to] = redo ? [future, past] : [past, future]
    invalidate()
    to.value = [...to.value, table.value]
    table.value = from.value.at(-1)!
    from.value = from.value.slice(0, -1)
    if (selected.value?.kind === 'R' && !table.value.rows.some(row => row.id === selected.value?.id)) select(null)
  }

  async function send(pending: PendingWrite) {
    const current = doc.value!
    const origin = instance
    const { action, snapshot, execute } = pending
    invalidate()
    operation.value = action
    error.value = ''
    try {
      const copy = await execute()
      if (uncertain.value) {
        const latest = await relationApi.load(current.id)
        if (latest.binding !== copy.binding || latest.version !== copy.version) {
          throw new ApiError('操作已生效，服务器上已有更新。', 409, [])
        }
      }
      if (instance !== origin || conflict.value) return false
      uncertain.value = undefined
      documents.value = documents.value.map(item => item.id === copy.id ? { ...item, submitted: copy.submitted } : item)
      if (action === 'draft') {
        doc.value = copy
        saved.value = snapshot
      } else reset(copy)
      return true
    } catch (e) {
      if (obsolete(e, origin, current)) return false
      if (e instanceof ApiError && e.status < 500 && e.status !== 408) {
        uncertain.value = undefined
        diagnostics.value = e.issues
        error.value = e.message
      } else {
        uncertain.value = pending
        error.value = '未收到完整回执，请用原请求核实结果。'
      }
      return false
    } finally {
      if (instance === origin) {
        operation.value = undefined
        if (edit.value && !error.value) refresh()
      }
    }
  }

  function write(action: Write) {
    const copy = doc.value
    if (!copy || operation.value || uncertain.value || conflict.value || deleting.value) return false
    if (action === 'withdraw' ? !copy.submitted || !copy.canWithdraw : copy.submitted) return false
    if (action === 'submit' && edit.value) return false
    const snapshot = table.value
    return send({ action, snapshot, execute: relationApi.prepare(copy, action, snapshot.rows, snapshot.nextNumber) })
  }

  return reactive({
    documents, doc, table, selected, active, edit, deleting, preview, candidates, checking, diagnostics, operation, uncertain, error,
    conflict, labels, items, propositions, type, dirty, locked, canUndo, canRedo, status, load, select, refresh, start,
    position, targetPosition, choices, alternatives, outerTypes, related, pick, reversible,
    canCreate, canAppend, withoutArgument, canPickPair, ports, canConnect,
    connect, endpointChoices, chooseEndpoint,
    changeType, setArgs, cancel, apply, undo: () => history(false), redo: () => history(true), write,
    retry: () => uncertain.value && !operation.value && send(uncertain.value),
  })
}
