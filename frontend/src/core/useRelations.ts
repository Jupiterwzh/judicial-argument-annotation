import { computed, reactive, ref, shallowRef } from 'vue'
import { ApiError, type Issue, type Summary } from './api'
import { describe } from './annotations'
import { relationApi, type Edit, type PartialRow, type Preview, type Ref,
  type RelationCopy, type RelationTable, type Row, type Write } from './relations'

type Snapshot = RelationTable & { nextNumber: number }
type PendingEdit = { action: Edit['action'], partial: PartialRow }
type PendingWrite = { action: Write, snapshot: Snapshot, execute: () => Promise<RelationCopy> }
export type RelationWorkbench = ReturnType<typeof useRelations>

function message(error: unknown) {
  return error instanceof ApiError ? error.message : '请求未完成，请检查连接后重试。'
}

export function useRelations() {
  const documents = shallowRef<Summary[]>([])
  const doc = shallowRef<RelationCopy>()
  const table = shallowRef<Snapshot>({ rows: [], roles: {}, nextNumber: 1 })
  const saved = shallowRef(table.value)
  const past = shallowRef<Snapshot[]>([])
  const future = shallowRef<Snapshot[]>([])
  const selected = shallowRef<Ref | null>(null)
  const edit = shallowRef<PendingEdit>()
  const preview = shallowRef<Preview>()
  const candidates = shallowRef<Ref[][]>([])
  const checking = ref(false)
  const diagnostics = shallowRef<Issue[]>([])
  const operation = ref<'load' | Write>()
  const uncertain = shallowRef<PendingWrite>()
  const error = ref('')
  const conflict = ref(false)
  const labels = computed(() => doc.value?.labels ?? [])
  const propositions = computed(() => describe(doc.value?.items ?? [], labels.value).filter(p => p.number !== null))
  const type = computed(() => doc.value?.types.find(t => t.code === edit.value?.partial.type))
  const dirty = computed(() => saved.value !== table.value)
  const locked = computed(() => !doc.value || doc.value.submitted || conflict.value ||
    (operation.value && operation.value !== 'draft') || !!uncertain.value)
  const canUndo = computed(() => !locked.value && !edit.value && !!past.value.length)
  const canRedo = computed(() => !locked.value && !edit.value && !!future.value.length)
  const status = computed(() => {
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
      invalidate()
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
        const issues = e instanceof ApiError && e.issues.length ? e.issues : [{ message: message(e) }]
        diagnostics.value = [...diagnostics.value, ...issues]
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
      if (token === revision) checking.value = false
    })
  }

  function start(action: Edit['action'], args: Ref[] = [], row?: Row) {
    if (locked.value || edit.value || (action !== 'add' && !row)) return
    const first = doc.value!.types[0]
    const partial = row ?? { id: 'R' + table.value.nextNumber, type: first.code, args }
    edit.value = { action, partial }
    changeType(partial.type)
  }

  function update(type: string, args: (Ref | null)[]) {
    if (locked.value || !edit.value) return
    edit.value = { action: edit.value.action, partial: { id: edit.value.partial.id, type, args } }
    refresh()
  }

  function changeType(code: string) {
    const next = doc.value?.types.find(t => t.code === code)
    if (!edit.value || !next) return
    const args = edit.value.partial.args.slice(0, next.max ?? undefined)
    while (args.length < next.min) args.push(null)
    update(code, args)
  }

  function setArgs(args: (Ref | null)[]) {
    if (!type.value || args.length < type.value.min || args.length > (type.value.max ?? Infinity)) return
    update(type.value.code, args)
  }

  function cancel() {
    invalidate()
    edit.value = undefined
  }

  function apply() {
    if (!preview.value || !edit.value || locked.value || operation.value || checking.value || diagnostics.value.length) return
    const { action, partial } = edit.value
    const { rows, roles } = preview.value
    past.value = [...past.value, table.value]
    future.value = []
    table.value = { rows, roles, nextNumber: table.value.nextNumber + Number(action === 'add') }
    select(action === 'delete' ? null : { kind: 'R', id: partial.id })
    cancel()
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
    if (!copy || operation.value || uncertain.value || conflict.value) return false
    if (action === 'withdraw' ? !copy.submitted || !copy.canWithdraw : copy.submitted) return false
    if (action === 'submit' && edit.value) return false
    const snapshot = table.value
    return send({ action, snapshot, execute: relationApi.prepare(copy, action, snapshot.rows, snapshot.nextNumber) })
  }

  return reactive({
    documents, doc, table, selected, edit, preview, candidates, checking, diagnostics, operation, uncertain, error,
    conflict, labels, propositions, type, dirty, locked, canUndo, canRedo, status, load, select, refresh, start,
    changeType, setArgs, cancel, apply, undo: () => history(false), redo: () => history(true), write,
    retry: () => uncertain.value && !operation.value && send(uncertain.value),
  })
}
