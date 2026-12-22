import { computed, reactive, ref, shallowRef } from 'vue'
import { ApiError, type Issue, type Summary } from './api'
import { describe } from './annotations'
import { argumentRules, descendants, type EndpointOptions } from './arguments'
import {
  relationApi,
  type Edit,
  type PartialRow,
  type Preview,
  type Ref,
  type RelationCopy,
  type RelationTable,
  type RelationType,
  type Row,
  type Write,
} from './relations'

type Snapshot = RelationTable & { nextNumber: number }
type PendingEdit = {
  action: Edit['action']
  partial: PartialRow
  groups?: Ref[][]
  unresolved?: RelationType[]
}
type PendingWrite = { action: Write; snapshot: Snapshot; execute: () => Promise<RelationCopy> }
export type RelationWorkbench = ReturnType<typeof useRelations>

function message(error: unknown) {
  if (error instanceof ApiError) return error.message
  if (error instanceof Error && error.name === 'TimeoutError') return '请求超时，请稍后重试。'
  if (error instanceof SyntaxError) return '无法解析服务器响应，请稍后重试。'
  return '请求未完成，请检查连接后重试。'
}

export function useRelations(preferredId?: string) {
  const documents = shallowRef<Summary[]>([])
  const doc = shallowRef<RelationCopy>()
  const table = shallowRef<Snapshot>({ rows: [], roles: {}, nextNumber: 1 })
  const saved = shallowRef(table.value)
  const past = shallowRef<Snapshot[]>([])
  const future = shallowRef<Snapshot[]>([])
  const tool = ref<'select' | 'quick' | 'pan'>('select')
  const quick = computed(() => tool.value === 'quick')
  const selection = shallowRef<Ref[]>([])
  const focus = shallowRef<Ref>()
  const selected = computed(() => focus.value ?? selection.value.at(-1) ?? null)
  const selectedIds = computed(
    () => new Set((focus.value ? [focus.value] : selection.value).map((item) => item.id)),
  )
  const active = computed(() =>
    !quick.value && selection.value.length === 1
      ? table.value.rows.find((row) => row.id === selection.value[0].id)
      : undefined,
  )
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
  const propositions = computed(() => items.value.filter((p) => p.number !== null))
  const rules = computed(() =>
    argumentRules(labels.value, propositions.value, table.value.rows, doc.value?.types ?? []),
  )
  const type = computed(() => doc.value?.types.find((t) => t.code === edit.value?.partial.type))
  const applicable = (args: PartialRow['args'], id?: string, extend = false) =>
    doc.value?.types.filter((t) => rules.value.arrange(t, args, id, extend)) ?? []
  // 快速新建只接受按输入顺序就位的参数，不能让自动换位把终点当成起点。
  function inOrder(type: RelationType, args: PartialRow['args'], extend = false) {
    const placed = rules.value.arrange(type, args, undefined, extend)
    return placed && args.every((item, i) => placed[i]?.id === item?.id)
  }
  const creationTypes = computed(
    () =>
      doc.value?.types.filter(
        (type) =>
          selection.value.length >= type.min &&
          (quick.value
            ? inOrder(type, selection.value)
            : rules.value.arrange(type, selection.value)),
      ) ?? [],
  )
  function viable(args: Ref[]) {
    return doc.value?.types.some((type) => inOrder(type, args, true))
  }
  const nextOptions = computed(() => {
    if (!quick.value || edit.value || locked.value) return
    return rules.value
      .available()
      .filter((item) => !selectedIds.value.has(item.id) && viable([...selection.value, item]))
  })
  function createSelection() {
    const type =
      creationTypes.value.find((t) => inOrder(t, selection.value)) ?? creationTypes.value[0]
    if (type) start('add', selection.value, undefined, type.code)
  }
  function setSelection(args: Ref[]) {
    selection.value = args
    if (quick.value && args.length && !nextOptions.value?.length) createSelection()
  }
  function setTool(next: typeof tool.value) {
    if (edit.value || tool.value === next || (next === 'quick' && locked.value)) return
    tool.value = next
    if (quick.value) setSelection(viable(selection.value) ? selection.value : [])
  }
  function canAppend(row: PartialRow) {
    const definition = doc.value?.types.find((t) => t.code === row.type)
    return (
      !!definition &&
      !row.args.includes(null) &&
      row.args.length < (definition.max ?? Infinity) &&
      !!rules.value.arrange(definition, [...row.args, null], row.id)
    )
  }
  function withoutArgument(index: number) {
    const pending = edit.value
    if (!pending || !type.value) return
    const { id, args } = pending.partial
    const next = args.slice()
    next.splice(index, 1)
    if (
      next.length >= type.value.min &&
      (next.includes(null) || !rules.value.occupied(next as Ref[], id))
    )
      return next
    if (args[index]) return args.map((arg, i) => (i === index ? null : arg))
  }
  function ports(groups: Ref[][]) {
    return rules.value.ports(doc.value!.types, groups)
  }
  function canConnect(from: Ref[], to: Ref[]) {
    return doc.value!.types.some((t) =>
      from.some((a) => to.some((b) => rules.value.arrange(t, [a, b]))),
    )
  }
  const alternatives = computed(() => {
    const pending = edit.value
    if (quick.value && pending?.action === 'add') {
      return doc.value!.types.filter((t) => inOrder(t, pending.partial.args))
    }
    if (!pending?.unresolved) return applicable(pending?.partial.args ?? [], pending?.partial.id)
    return rules.value.connection(doc.value!.types, pending.partial.args, pending.groups!)!.types
  })
  const endpointChoices = computed(() => {
    const pending = edit.value
    if (!pending?.groups) return []
    const { groups, partial, unresolved } = pending
    return groups.map((group, i) =>
      group.length < 2
        ? []
        : group.filter((item) => {
            const next = partial.args.slice()
            next[i] = item
            return unresolved
              ? !!rules.value.connection(unresolved, next, groups)
              : applicable(next).length > 0
          }),
    )
  })
  const reversible = computed(() => {
    const args = edit.value?.partial.args
    if (edit.value?.unresolved || !type.value?.ordered || args?.length !== 2) return false
    const reverse = args.slice().reverse()
    return rules.value
      .arrange(type.value, reverse, edit.value?.partial.id)
      ?.every((arg, i) => arg === reverse[i])
  })
  const related = computed(() =>
    descendants(table.value.rows, edit.value?.partial.args ?? selection.value),
  )
  const choices = computed(() => {
    if (nextOptions.value) return [...selection.value, ...nextOptions.value]
    const i = position.value
    if (i < 0 || !edit.value || !type.value || locked.value) return
    if (edit.value.unresolved && !edit.value.partial.args[i]) return endpointChoices.value[i]
    const { id, args } = edit.value.partial
    const pool = (!flexible.value && candidates.value[i]) || rules.value.available(id)
    return pool.filter((item) => {
      const next = args.slice()
      next[i] = item
      if (edit.value?.unresolved)
        return !!rules.value.connection(edit.value.unresolved, next, edit.value.groups!)
      if (flexible.value) return applicable(next, id, !args[i]).length > 0
      return rules.value.arrange(type.value!, next, id, !args[i])?.[i]?.id === item.id
    })
  })
  const dirty = computed(() => saved.value !== table.value)
  const navigationBlock = computed(() => {
    if (conflict.value) return '请核对最新版本'
    if (uncertain.value) return '请核实写入结果'
    if (operation.value) return '请等待当前操作完成'
    if (deleting.value) return '正在检查删除影响，按 Esc 取消'
    if (edit.value) return '请先确认或取消正在编辑的关系'
    return ''
  })
  const locked = computed(
    () =>
      !doc.value ||
      doc.value.submitted ||
      conflict.value ||
      (operation.value && operation.value !== 'draft') ||
      !!uncertain.value,
  )
  const graphPreview = computed(() => {
    if (
      !edit.value ||
      deleting.value ||
      !preview.value ||
      checking.value ||
      diagnostics.value.length ||
      locked.value
    )
      return
    return { id: edit.value.partial.id, rows: preview.value.rows }
  })
  const canUndo = computed(() => !locked.value && !edit.value && !!past.value.length)
  const canRedo = computed(() => !locked.value && !edit.value && !!future.value.length)
  const status = computed(() => {
    if (deleting.value && checking.value) return '检查删除影响中'
    if (operation.value)
      return { load: '加载中', draft: '保存中', submit: '提交中', withdraw: '撤回中' }[
        operation.value
      ]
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
    if (copy) {
      const { id, title, submitted } = copy
      documents.value = documents.value.map((item) =>
        item.id === id ? { id, title, submitted } : item,
      )
    }
    table.value = saved.value = copy
      ? { rows: copy.rows, roles: copy.roles, nextNumber: copy.nextNumber }
      : { rows: [], roles: {}, nextNumber: 1 }
    conflict.value = false
    uncertain.value = undefined
    edit.value = undefined
    position.value = -1
    tool.value = 'select'
    focus.value = undefined
    selection.value = []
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
        id = documents.value.find((item) => item.id === preferredId)?.id ?? documents.value[0]?.id
      }
      if (id) reset(await relationApi.load(id))
    } catch (e) {
      if (doc.value && id !== doc.value.id) {
        if (e instanceof ApiError && e.status === 403)
          documents.value = documents.value.filter((item) => item.id !== id)
        error.value = message(e)
      } else if (!obsolete(e, origin, doc.value)) error.value = message(e)
    } finally {
      operation.value = undefined
      if (edit.value) refresh()
    }
  }

  async function open(id: string) {
    if (
      navigationBlock.value ||
      id === doc.value?.id ||
      !documents.value.some((item) => item.id === id)
    )
      return
    if (dirty.value && !(await write('draft'))) return
    // 草稿只确认发出时的快照，等待回执期间仍可撤销或开始另一项编辑。
    if (!dirty.value && !navigationBlock.value) await load(id)
  }

  function selectMany(items: Ref[]) {
    if (!edit.value && tool.value === 'select') setSelection(items)
  }

  function select(target: Ref | null) {
    if (deleting.value) cancel()
    if (edit.value) focus.value = target ?? undefined
    else selection.value = target ? [target] : []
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
    const ready =
      action === 'delete' ||
      (args.every(Boolean) &&
        (action !== 'replace' || !rules.value.unchanged(partial, type.value!)))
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
        const issues =
          e instanceof ApiError && e.issues.length ? e.issues : [{ message: message(e) }]
        const combined = diagnostics.value.slice()
        for (const issue of issues) {
          if (!combined.some((d) => d.id === issue.id && d.message === issue.message))
            combined.push(issue)
        }
        diagnostics.value = combined
      }
    }

    const checks = []
    if (action !== 'delete') {
      args.forEach((_, i) => {
        checks.push(
          run(relationApi.candidates(current, rows, partial, i), (result) => {
            const choices = candidates.value.slice()
            choices[i] = result
            candidates.value = choices
          }),
        )
      })
    }
    if (ready) {
      const change: Edit =
        action === 'delete' ? { action, id } : { action, id, row: partial as Row }
      checks.push(
        run(relationApi.preview(current, rows, change), (result) => {
          preview.value = result
        }),
      )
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
      row = table.value.rows.find((item) => item.id === row?.id)
      if (operation.value || !row) return
      error.value = ''
    }
    const first =
      doc.value!.types.find((t) => t.code === (row?.type ?? code)) ?? applicable(args)[0]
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
    const unresolved = args.some((arg, i) => !arg && result.groups[i].length)
      ? result.types
      : undefined
    const partial = { id: 'R' + table.value.nextNumber, type: result.types[0].code, args }
    flexible.value = false
    edit.value = { action: 'add', partial, groups: result.groups, unresolved }
    targetPosition(args.indexOf(null))
    refresh()
  }

  function connect(from: Ref, to: Ref, options: EndpointOptions = {}) {
    if (locked.value || edit.value || quick.value) return
    const types = doc.value!.types
    const groups = [options.from ?? [from], options.to ?? [to]]
    const args = [from, to].map((hit, i) =>
      hit.kind === 'P' || groups[i].length === 1 ? hit : null,
    )
    openConnection(types, args, groups)
  }

  function chooseEndpoint(index: number, item: Ref) {
    const pending = edit.value
    if (
      locked.value ||
      !pending?.groups ||
      !endpointChoices.value[index]?.some((c) => c.id === item.id)
    )
      return
    const next = pending.partial.args.slice()
    next[index] = item
    if (pending.unresolved) return openConnection(pending.unresolved, next, pending.groups)
    const types = applicable(next)
    const target = types.find((t) => t.code === pending.partial.type) ?? types[0]
    update(target.code, rules.value.arrange(target, next)!)
  }

  function pick(item: Ref, shift = false) {
    const pending = edit.value
    if (deleting.value) return select(item)
    if (!pending) {
      if (!quick.value && !shift) return select(item)
      if (quick.value && !choices.value?.some((option) => option.id === item.id)) return
      const args = selectedIds.value.has(item.id)
        ? selection.value.filter((arg) => arg.id !== item.id)
        : [...selection.value, item]
      setSelection(!quick.value || viable(args) ? args : [])
      return
    }
    if (locked.value) return
    const index = position.value
    if (index < 0 || !type.value) return select(item)
    if (!choices.value?.some((c) => c.id === item.id)) return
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
    const groups =
      previous &&
      args.map((arg) => previous.find((group) => group.some((c) => c.id === arg?.id)) ?? [])
    edit.value = {
      action: edit.value.action,
      partial: { id: edit.value.partial.id, type, args },
      groups,
    }
    targetPosition(args.indexOf(null))
    refresh()
  }

  function changeType(code: string) {
    const next = doc.value?.types.find((t) => t.code === code)
    if (!edit.value || !next || locked.value || !alternatives.value.includes(next)) return
    if (edit.value.unresolved)
      return openConnection([next], edit.value.partial.args, edit.value.groups!)
    const args = rules.value.arrange(next, edit.value.partial.args, edit.value.partial.id)
    if (!args) return
    flexible.value = false
    update(code, args)
  }

  function setArgs(args: (Ref | null)[]) {
    if (!type.value || args.length < type.value.min || args.length > (type.value.max ?? Infinity))
      return
    flexible.value = false
    update(type.value.code, args)
  }

  function cancel() {
    focus.value = undefined
    invalidate()
    edit.value = undefined
    targetPosition(-1)
  }

  function apply() {
    if (
      !preview.value ||
      !edit.value ||
      locked.value ||
      operation.value ||
      checking.value ||
      diagnostics.value.length
    )
      return
    const { action, partial } = edit.value
    const { rows, roles } = preview.value
    past.value = [...past.value, table.value]
    future.value = []
    table.value = { rows, roles, nextNumber: table.value.nextNumber + Number(action === 'add') }
    cancel()
    if (quick.value) select(null)
    else if (action !== 'delete') select({ kind: 'R', id: partial.id })
    else retainSelection()
  }

  function retainSelection() {
    const remaining = selection.value.filter(
      (item) => item.kind === 'P' || table.value.rows.some((row) => row.id === item.id),
    )
    selection.value = quick.value && !viable(remaining) ? [] : remaining
  }

  function history(redo: boolean) {
    if (!(redo ? canRedo : canUndo).value) return
    const [from, to] = redo ? [future, past] : [past, future]
    invalidate()
    to.value = [...to.value, table.value]
    table.value = from.value.at(-1)!
    from.value = from.value.slice(0, -1)
    retainSelection()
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
    if (!copy || operation.value || uncertain.value || conflict.value || deleting.value)
      return false
    if (action === 'withdraw' ? !copy.submitted || !copy.canWithdraw : copy.submitted) return false
    if (action === 'submit' && edit.value) return false
    const snapshot = table.value
    return send({
      action,
      snapshot,
      execute: relationApi.prepare(copy, action, snapshot.rows, snapshot.nextNumber),
    })
  }

  return reactive({
    documents,
    doc,
    table,
    selected,
    active,
    edit,
    deleting,
    preview,
    graphPreview,
    candidates,
    checking,
    diagnostics,
    operation,
    uncertain,
    error,
    conflict,
    labels,
    items,
    propositions,
    type,
    dirty,
    locked,
    canUndo,
    canRedo,
    status,
    load,
    open,
    navigationBlock,
    select,
    selectMany,
    refresh,
    start,
    position,
    targetPosition,
    choices,
    alternatives,
    related,
    pick,
    reversible,
    quick,
    tool,
    setTool,
    selection,
    selectedIds,
    creationTypes,
    createSelection,
    canAppend,
    withoutArgument,
    ports,
    canConnect,
    connect,
    endpointChoices,
    chooseEndpoint,
    changeType,
    setArgs,
    cancel,
    apply,
    undo: () => history(false),
    redo: () => history(true),
    write,
    retry: () => uncertain.value && !operation.value && send(uncertain.value),
  })
}
