import { computed, reactive, ref, shallowRef } from 'vue'
import { createApi, ApiError } from './api'
import { affects, decisionSummary, envelope, proposals, sameItem } from './adjudication'
import { describe, inside, labelPath, overlaps, validate } from './annotations'
import type { DocumentCopy, Draft, Issue, Segment, Span, Summary } from './api'

export type { DocumentCopy, Issue, Label, Span, Segment, Summary } from './api'
export type { Item } from './annotations'
export type Workbench = ReturnType<typeof useWorkbench>

type Operation = 'loading' | 'saving' | 'autosaving' | 'submitting' | 'withdrawing'
type Action = 'draft' | 'submit' | 'withdraw' | 'reset'
// “拟舍弃”只在本页等待确认，可随编辑撤销，未确认的意向不作为裁定决定写入服务端。
type WorkingDraft = Draft & { discarding?: string[] }
type PendingWrite = {
  action: Action
  current: DocumentCopy
  snapshot: WorkingDraft
  receipt?: DocumentCopy
}
const operations = {
  draft: 'saving',
  submit: 'submitting',
  withdraw: 'withdrawing',
  reset: 'loading',
} as const

/** 编辑失败逐次通知，网络与版本错误保留在 error 中供用户恢复。 */
export function useWorkbench(onEditError?: (message: string) => void, adjudicating = false) {
  const api = createApi(adjudicating)
  const documents = shallowRef<Summary[]>([])
  const doc = shallowRef<DocumentCopy | null>(null)
  const draft = shallowRef<WorkingDraft>({ range: { start: 0, end: 0 }, items: [] })
  const saved = shallowRef(draft.value)
  const past = shallowRef<WorkingDraft[]>([])
  const future = shallowRef<WorkingDraft[]>([])
  const selectedId = ref<string | null>(null)
  const operation = ref<Operation | null>(null)
  const failed = ref<Operation | null>(null)
  const autoSaved = ref(false)
  const error = ref('')
  const serverIssues = shallowRef<Issue[]>([])
  const conflict = ref(false)
  const unresolved = shallowRef<PendingWrite>()
  const uncertain = computed(() => !!unresolved.value)
  const points = computed(() => Array.from(doc.value?.text ?? ''))
  const labels = computed(() => doc.value?.labels ?? [])
  const items = computed(() => describe(draft.value.items, labels.value))
  const range = computed(() => draft.value.range)
  const review = computed(() => draft.value.review)
  const discarding = computed(() => draft.value.discarding ?? [])
  const groups = computed(() => doc.value?.comparison?.groups ?? [])
  const pending = computed(() =>
    groups.value.filter((group) => !review.value?.confirmed.includes(group.id)),
  )
  const decisions = computed(() =>
    groups.value.flatMap((group, index) => {
      if (!review.value?.confirmed.includes(group.id)) return []
      const span = envelope(group.candidates.map(({ item }) => item))
      const kept = items.value.filter((item) => affects(group, item))
      const text = points.value.slice(span.start, span.end).join('')
      const sources = doc.value!.comparison!.submissions.map((entry) => entry.source)
      const summary = decisionSummary(proposals(group, sources), kept)
      return [{ id: group.id, number: index + 1, span, text, kept, summary }]
    }),
  )
  const origin = computed(() => {
    const originals = doc.value?.comparison?.submissions.flatMap((entry) => entry.items) ?? []
    return new Map(
      items.value.map((item) => {
        const count = originals.filter((other) => sameItem(item, other)).length
        return [
          item.id,
          count === 0
            ? '裁定增改'
            : count === doc.value?.comparison?.submissions.length
              ? '共同项'
              : '采纳原标注',
        ]
      }),
    )
  })
  const busy = computed(() => operation.value !== null)
  const autosaving = computed(() => operation.value === 'autosaving')
  const submitted = computed(() => !!doc.value?.submitted)
  const editable = computed(
    () =>
      !!doc.value &&
      (!busy.value || autosaving.value) &&
      !submitted.value &&
      !conflict.value &&
      !uncertain.value,
  )
  const canEditItems = computed(() => editable.value && review.value?.rangeConfirmed !== false)
  const dirty = computed(() => draft.value !== saved.value)
  const status = computed(() => {
    if (operation.value) return operation.value
    if (failed.value) return failed.value === 'autosaving' ? 'autosaveFailed' : 'failed'
    if (dirty.value) return 'dirty'
    if (!doc.value) return 'idle'
    return autoSaved.value ? 'autosaved' : 'saved'
  })
  const canUndo = computed(() => editable.value && past.value.length > 0)
  const canRedo = computed(() => editable.value && future.value.length > 0)
  const issues = computed(() =>
    doc.value ? [...validate(range.value, items.value, points.value), ...serverIssues.value] : [],
  )

  function select(id: string | null) {
    selectedId.value = items.value.some((item) => item.id === id) ? id : null
  }

  function reject(message: string) {
    onEditError?.(message)
    return false
  }

  function clearMessages() {
    error.value = ''
    serverIssues.value = []
    failed.value = null
  }

  function change(next: WorkingDraft) {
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
    return draft.value.items.find((item) => item.id === id)
  }

  function replace(ids: string[], segments: Segment[] = [], discard?: string) {
    if (!canEditItems.value) return false
    const current = draft.value
    const next = current.items.filter((item) => !ids.includes(item.id))
    const affected = [...current.items.filter((item) => ids.includes(item.id)), ...segments]
    function unaffected(id: string) {
      const group = groups.value.find((entry) => entry.id === id)
      return group && !affected.some((item) => affects(group, item))
    }
    const pendingDiscard = discarding.value.filter(unaffected)
    if (discard && !pendingDiscard.includes(discard)) pendingDiscard.push(discard)
    return change({
      range: range.value,
      items: next.concat(segments).sort((a, b) => a.start - b.start),
      ...(current.review && {
        review: { ...current.review, confirmed: current.review.confirmed.filter(unaffected) },
        discarding: pendingDiscard,
      }),
    })
  }

  function decide(id: string, confirm: boolean) {
    const current = review.value
    const group = groups.value.find((entry) => entry.id === id)
    if (!canEditItems.value || !current || !group) return false
    if (
      confirm &&
      !discarding.value.includes(id) &&
      !items.value.some((item) => affects(group, item))
    )
      return reject('请先选择要保留的条目，或明确舍弃本组')
    if (current.confirmed.includes(id) === confirm) return false
    const confirmed = confirm
      ? [...current.confirmed, id]
      : current.confirmed.filter((key) => key !== id)
    return change({
      ...draft.value,
      discarding: discarding.value.filter((key) => key !== id),
      review: { ...current, confirmed },
    })
  }

  function choose(id: string, candidateIds: string[]) {
    const group = groups.value.find((entry) => entry.id === id)
    if (!canEditItems.value || !group || review.value?.confirmed.includes(id)) return false
    const originals = group.candidates.map((entry) => entry.item)
    const chosen = originals.filter((item) => candidateIds.includes(item.id))
    if (chosen.length !== candidateIds.length) return false
    const replaced = draft.value.items.filter((item) =>
      originals.some((original) => sameItem(original, item)),
    )
    const kept = draft.value.items.filter((item) => !replaced.includes(item))
    for (const item of chosen) {
      const conflict = [...kept, ...chosen.filter((other) => other !== item)].find(
        (other) => other.id === item.id || overlaps(item, other),
      )
      if (conflict) return reject('与「' + conflict.text + '」冲突，请先移除或调整该片段')
    }
    return replace(
      replaced.map((item) => item.id),
      chosen,
      chosen.length === 0 ? id : undefined,
    )
  }

  function segment(start: number, end: number, codes: string[], id: string = crypto.randomUUID()) {
    return { id, start, end, text: points.value.slice(start, end).join(''), labels: codes }
  }

  function draw(start: number, end: number, old?: Segment) {
    if (!canEditItems.value || start === end) return false
    if (!inside({ start, end }, range.value)) return reject('请在裁判理由范围内划选')
    const conflicts = items.value.filter(
      (item) => item.id !== old?.id && overlaps(item, { start, end }),
    )
    if (conflicts.length === 1 && conflicts[0].start === start && conflicts[0].end === end) {
      return reject('请勿重复划选')
    }
    if (conflicts.length) {
      return reject('命题重叠')
    }
    if (old && old.start === start && old.end === end) return true
    return replace(old ? [old.id] : [], [segment(start, end, old?.labels ?? [], old?.id)])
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
    return replace([id], [{ ...old, labels: path }])
  }

  function remove(id: string) {
    return editable.value && !!find(id) && replace([id])
  }

  function checkRange(next: Span) {
    if (!editable.value) return false
    if (!inside(next, { start: 0, end: points.value.length }))
      return reject('请选择有效的裁判理由范围')
    if (review.value) return true
    const outside = items.value.filter((item) => !inside(item, next))
    if (outside.length)
      return reject(
        '以下片段将超出范围：' + outside.map((item) => '「' + item.text + '」').join('、'),
      )
    return true
  }

  function setRange(start: number, end: number) {
    const next = { start, end }
    if (!checkRange(next)) return false
    const current = review.value
    if (start === range.value.start && end === range.value.end && current?.rangeConfirmed !== false)
      return true
    return change({
      ...draft.value,
      range: next,
      review: current && { ...current, rangeConfirmed: true },
    })
  }

  function split(id: string, at: number) {
    const old = find(id)
    if (!editable.value || !old) return false
    if (!Number.isInteger(at) || at <= old.start || at >= old.end)
      return reject('请选择片段内部的拆分位置')
    return replace([id], [segment(old.start, at, old.labels, id), segment(at, old.end, old.labels)])
  }

  async function run(task: Operation, execute: () => Promise<void>) {
    if (busy.value) return false
    const snapshot = draft.value
    operation.value = task
    clearMessages()
    try {
      await execute()
      return true
    } catch (e) {
      failed.value = task
      if (uncertain.value) {
        error.value = '未收到完整回执，请用原请求核实结果。'
      } else if (e instanceof ApiError) {
        if (adjudicating && e.status === 403) {
          api.clear()
          documents.value = []
          doc.value = null
          draft.value = { range: { start: 0, end: 0 }, items: [] }
          saved.value = draft.value
          past.value = []
          future.value = []
          selectedId.value = null
          conflict.value = false
          error.value = e.message
          return false
        }
        if (task === 'submitting' && e.status === 422) {
          serverIssues.value = e.issues.length ? e.issues : [{ message: e.message }]
          return false
        }
        if (draft.value === snapshot) serverIssues.value = e.issues
        if (e.status === 409 || e.status === 403) conflict.value = true
        error.value = e.message
      } else error.value = '无法连接服务器，请检查连接后重试'
      return false
    } finally {
      operation.value = null
    }
  }

  function accept(copy: DocumentCopy) {
    doc.value = copy
    documents.value = documents.value.map((entry) =>
      entry.id === copy.id ? { id: copy.id, title: copy.title, submitted: copy.submitted } : entry,
    )
    conflict.value = false
    selectedId.value = null
    past.value = []
    future.value = []
    draft.value = { range: copy.range, items: copy.items, review: copy.review }
    saved.value = draft.value
    autoSaved.value = false
  }

  function init() {
    if (uncertain.value) return Promise.resolve(false)
    return run('loading', async () => {
      documents.value = await api.list()
      const first = documents.value[0]
      if (first) accept(await api.load(first.id))
    })
  }

  async function write(action: Action, automatic = false) {
    const current = doc.value
    if (!current || busy.value || conflict.value || uncertain.value) return false
    if (action === 'withdraw' ? !submitted.value || !current.canWithdraw : submitted.value)
      return false
    if (action === 'reset' && !review.value) return false
    if (
      action === 'submit' &&
      (issues.value.length || review.value?.rangeConfirmed === false || pending.value.length)
    )
      return false
    return send({ current, action, snapshot: draft.value }, automatic)
  }

  function send(pendingWrite: PendingWrite, automatic = false) {
    const { current, action, snapshot } = pendingWrite
    return run(automatic ? 'autosaving' : operations[action], async () => {
      try {
        pendingWrite.receipt ??= await api.write(current, action, snapshot)
        if (uncertain.value) {
          const latest = await api.load(current.id)
          const { version, binding } = pendingWrite.receipt
          if (latest.version !== version || latest.binding !== binding)
            throw new ApiError('操作已生效，服务器上已有更新。', 409, [])
        }
        unresolved.value = undefined
      } catch (e) {
        const unknown = !(e instanceof ApiError) || e.status === 408 || e.status >= 500
        unresolved.value = adjudicating && unknown ? pendingWrite : undefined
        throw e
      }
      const copy = pendingWrite.receipt
      if (action !== 'draft') return accept(copy)
      // 保存只确认请求发出时的不可变快照。在途编辑、选中项和撤销栈仍属于当前工作副本。
      doc.value = { ...copy, labels: current.labels }
      saved.value = snapshot
      autoSaved.value = automatic
    })
  }

  async function open(id: string) {
    if (busy.value || uncertain.value) return false
    if (id === doc.value?.id) return true
    if (dirty.value && !(await write('draft'))) return false
    return run('loading', async () => accept(await api.load(id)))
  }

  function reload() {
    if (uncertain.value) return Promise.resolve(false)
    const current = doc.value
    return current ? run('loading', async () => accept(await api.load(current.id))) : init()
  }

  return reactive({
    documents,
    doc,
    labels,
    range,
    review,
    discarding,
    groups,
    pending,
    decisions,
    origin,
    decide,
    choose,
    reset: () => write('reset'),
    items,
    selectedId,
    canUndo,
    canRedo,
    dirty,
    busy,
    autosaving,
    submitted,
    conflict,
    uncertain,
    retry: async () => !!unresolved.value && send(unresolved.value),
    status,
    issues,
    error,
    serverIssues,
    init,
    open,
    reload,
    select,
    undo,
    redo,
    add: (start: number, end: number) => draw(start, end),
    redraw,
    setLabel,
    remove,
    checkRange,
    setRange,
    split,
    autosave: async () => dirty.value && write('draft', true),
    save: () => write('draft'),
    submit: () => write('submit'),
    withdraw: () => write('withdraw'),
  })
}
