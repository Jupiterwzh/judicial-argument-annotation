import { computed, reactive, ref, shallowRef } from 'vue'
import { createApi, ApiError } from './api'
import { describe, inside, labelPath, overlaps, validate } from './annotations'
import type { DocumentCopy, Draft, Issue, Segment, Summary } from './api'

export type { DocumentCopy, Issue, Label, Span, Segment, Summary } from './api'
export type { Item } from './annotations'
export type Workbench = ReturnType<typeof useWorkbench>

type Operation = 'loading' | 'saving' | 'submitting' | 'withdrawing'
type Action = 'draft' | 'submit' | 'withdraw'
const operations = { draft: 'saving', submit: 'submitting', withdraw: 'withdrawing' } as const

export function useWorkbench() {
  const api = createApi()
  const documents = shallowRef<Summary[]>([])
  const doc = shallowRef<DocumentCopy | null>(null)
  const draft = shallowRef<Draft>({ range: { start: 0, end: 0 }, items: [] })
  const saved = shallowRef(draft.value)
  const past = shallowRef<Draft[]>([])
  const future = shallowRef<Draft[]>([])
  const selectedId = ref<string | null>(null)
  const operation = ref<Operation | null>(null)
  const failed = ref(false)
  const error = ref('')
  const serverIssues = shallowRef<Issue[]>([])
  const conflict = ref(false)
  const points = computed(() => Array.from(doc.value?.text ?? ''))
  const labels = computed(() => doc.value?.labels ?? [])
  const items = computed(() => describe(draft.value.items, labels.value))
  const range = computed(() => draft.value.range)
  const busy = computed(() => operation.value !== null)
  const submitted = computed(() => !!doc.value?.submitted)
  const editable = computed(() => !!doc.value && !busy.value && !submitted.value && !conflict.value)
  const dirty = computed(() => draft.value !== saved.value)
  const status = computed(() => operation.value ?? (failed.value ? 'failed' :
    dirty.value ? 'dirty' : doc.value ? 'saved' : 'idle'))
  const canUndo = computed(() => editable.value && past.value.length > 0)
  const canRedo = computed(() => editable.value && future.value.length > 0)
  const issues = computed(() => doc.value
    ? [...validate(range.value, items.value, points.value), ...serverIssues.value]
    : [])

  function select(id: string | null) {
    selectedId.value = items.value.some(item => item.id === id) ? id : null
  }

  function reject(message: string) {
    error.value = message
    return false
  }

  function clearMessages() {
    error.value = ''
    serverIssues.value = []
    failed.value = false
  }

  function change(next: Draft) {
    clearMessages()
    past.value = [...past.value, draft.value]
    future.value = []
    draft.value = next
    select(selectedId.value)
    return true
  }

  function undo() {
    if (!canUndo.value) return false
    clearMessages()
    future.value = [...future.value, draft.value]
    draft.value = past.value.at(-1)!
    past.value = past.value.slice(0, -1)
    select(selectedId.value)
    return true
  }

  function redo() {
    if (!canRedo.value) return false
    clearMessages()
    past.value = [...past.value, draft.value]
    draft.value = future.value.at(-1)!
    future.value = future.value.slice(0, -1)
    select(selectedId.value)
    return true
  }

  function find(id: string) {
    return draft.value.items.find(item => item.id === id)
  }

  function replace(ids: string[], ...segments: Segment[]) {
    const next = draft.value.items.filter(item => !ids.includes(item.id))
    return change({ range: range.value, items: next.concat(segments).sort((a, b) => a.start - b.start) })
  }

  function segment(start: number, end: number, codes: string[], id: string = crypto.randomUUID()) {
    return { id, start, end, text: points.value.slice(start, end).join(''), labels: codes }
  }

  function draw(start: number, end: number, old?: Segment) {
    if (!editable.value || start === end) return false
    if (!inside({ start, end }, range.value)) return reject('请在裁判理由范围内划选')
    const conflicts = items.value.filter(item => item.id !== old?.id && overlaps(item, { start, end }))
    if (conflicts.length) {
      return reject('划选范围与以下片段重叠：' + conflicts.map(item => '「' + item.text + '」').join('、'))
    }
    if (old && old.start === start && old.end === end) return true
    return replace(old ? [old.id] : [], segment(start, end, old?.labels ?? [], old?.id))
  }

  function redraw(id: string, start: number, end: number) {
    const old = find(id)
    return !!old && draw(start, end, old)
  }

  function setLabel(id: string, code: string) {
    const old = find(id)
    if (!old || !editable.value) return false
    const path = labelPath(labels.value, code)
    if (!path) return reject('标签不属于当前标注规范')
    if ((old.labels.at(-1) ?? '') === code) return true
    return replace([id], { ...old, labels: path })
  }

  function remove(id: string) {
    return editable.value && !!find(id) && replace([id])
  }

  function setRange(start: number, end: number) {
    if (!editable.value) return false
    const next = { start, end }
    if (!inside(next, { start: 0, end: points.value.length })) return reject('请选择有效的裁判理由范围')
    const outside = items.value.filter(item => !inside(item, next))
    if (outside.length) return reject('以下片段将超出范围：' + outside.map(item => '「' + item.text + '」').join('、'))
    if (start === range.value.start && end === range.value.end) return true
    return change({ range: next, items: draft.value.items })
  }

  function split(id: string, at: number) {
    const old = find(id)
    if (!editable.value || !old) return false
    if (!Number.isInteger(at) || at <= old.start || at >= old.end) return reject('请选择片段内部的拆分位置')
    return replace([id], segment(old.start, at, old.labels, id), segment(at, old.end, old.labels))
  }

  function merge(id: string, nextId: string) {
    const a = find(id)
    const b = find(nextId)
    if (!editable.value || !a || !b) return false
    const [left, right] = a.start < b.start ? [a, b] : [b, a]
    if (left.end !== right.start) return reject('只能合并首尾相接的片段')
    const codes = left.labels.at(-1) === right.labels.at(-1) ? left.labels : []
    return replace([id, nextId], segment(left.start, right.end, codes, id))
  }

  async function run(task: Operation, execute: () => Promise<void>) {
    if (busy.value) return false
    operation.value = task
    clearMessages()
    try {
      await execute()
      return true
    } catch (e) {
      failed.value = true
      if (e instanceof ApiError) {
        serverIssues.value = e.issues
        if (e.status === 409 || e.status === 403) conflict.value = true
        return reject(e.message)
      }
      return reject('无法连接服务器，请检查连接后重试')
    } finally {
      operation.value = null
    }
  }

  function accept(copy: DocumentCopy, reset: boolean) {
    doc.value = copy
    documents.value = documents.value.map(entry => entry.id === copy.id
      ? { id: copy.id, title: copy.title, submitted: copy.submitted } : entry)
    conflict.value = false
    if (reset) {
      selectedId.value = null
      past.value = []
      future.value = []
      draft.value = { range: copy.range, items: copy.items }
    }
    saved.value = draft.value
  }

  function init() {
    return run('loading', async () => {
      documents.value = await api.list()
      const first = documents.value[0]
      if (first) accept(await api.load(first.id), true)
    })
  }

  async function write(action: Action) {
    const current = doc.value
    if (!current || busy.value || conflict.value) return false
    if (action === 'withdraw' ? !submitted.value || !current.canWithdraw : submitted.value) return false
    if (action === 'submit' && validate(range.value, items.value, points.value).length) {
      return reject('请先处理标注检查中的问题')
    }
    return run(operations[action], async () => {
      const copy = await api.write(current, action, draft.value)
      accept(copy, action !== 'draft')
    })
  }

  async function open(id: string) {
    if (busy.value) return false
    if (id === doc.value?.id) return true
    if (dirty.value && !(await write('draft'))) return false
    return run('loading', async () => accept(await api.load(id), true))
  }

  function reload() {
    const current = doc.value
    return current ? run('loading', async () => accept(await api.load(current.id), true)) : init()
  }

  return reactive({
    documents, doc, labels, range, items, selectedId, canUndo, canRedo, dirty, busy, submitted,
    conflict, status, issues, error, serverIssues, init, open, reload, select, undo, redo,
    add: (start: number, end: number) => draw(start, end),
    redraw, setLabel, remove, setRange, split, merge,
    save: () => write('draft'), submit: () => write('submit'), withdraw: () => write('withdraw'),
  })
}
