import { inside, overlaps, type Item } from './annotations'
import type { DocumentCopy, Segment, Span } from './api'

export interface Review {
  confirmed: string[]
  editingBase?: { range: Span; items: Segment[]; confirmed: string[] }
}

export interface Group {
  id: string
  candidates: { item: Segment; sources: string[] }[]
}

export interface Comparison {
  submissions: { source: string; range: Span; items: Segment[] }[]
  groups: Group[]
}

export type ReviewCopy = Omit<DocumentCopy, 'canWithdraw' | 'review' | 'comparison'> &
  Comparison &
  Review

export function rangeNoticeKey(doc: DocumentCopy) {
  if (!doc.comparison || doc.submitted) return
  const ranges = doc.comparison.submissions.map(({ range }) => [range.start, range.end])
  if (ranges.every(([start, end]) => start === ranges[0][0] && end === ranges[0][1])) return
  return 'adjudication.rangeNotice.' + JSON.stringify([doc.id, doc.binding, ranges])
}

function envelope(spans: Span[]) {
  return {
    start: Math.min(...spans.map((span) => span.start)),
    end: Math.max(...spans.map((span) => span.end)),
  }
}

function byPosition(a: { item: Segment }, b: { item: Segment }) {
  return a.item.start - b.item.start || a.item.end - b.item.end
}

function sameLabels(a: Segment, b: Segment) {
  return a.labels.length === b.labels.length && a.labels.every((code, i) => code === b.labels[i])
}

export function sameItem(a: Segment, b: Segment) {
  return a.start === b.start && a.end === b.end && sameLabels(a, b)
}

function difference({ candidates }: Group) {
  if (candidates.length === 1) return '部分提交'
  const first = candidates[0].item
  const boundsDiffer = candidates.some(
    ({ item }) => item.start !== first.start || item.end !== first.end,
  )
  if (!boundsDiffer) return '标签不同'
  return candidates.some(({ item }) => !sameLabels(item, first)) ? '范围和标签不同' : '范围不同'
}

export function prepareGroups({ submissions, groups }: Comparison, points: string[]) {
  const names = submissions.map(({ source }) => source)
  return groups.map((group) => {
    const span = envelope(group.candidates.map(({ item }) => item))
    const present = new Set(group.candidates.flatMap(({ sources }) => sources))
    return {
      ...group,
      span,
      text: points.slice(span.start, span.end).join(''),
      difference: difference(group),
      total: submissions.length,
      sources: names.filter((name) => present.has(name)),
      candidates: [...group.candidates].sort(byPosition),
    }
  })
}

function assessCandidate(
  { item, sources }: Group['candidates'][number],
  kept: Segment[],
  range: Span,
  group: Group,
) {
  const match = kept.find((other) => sameItem(item, other))
  const outside = !inside(item, range)
  let reason = ''
  if (!match) {
    const conflict = kept.find((other) => overlaps(item, other))
    if (outside) reason = '「' + item.text + '」超出裁判理由范围，请先调整范围'
    else if (conflict) {
      const original = group.candidates.some((candidate) => sameItem(conflict, candidate.item))
      reason =
        '与已保留的「' +
        conflict.text +
        '」冲突，' +
        (original ? '请先移除该条目' : '请先改判本组，撤销冲突的自定义内容')
    }
  }
  return { item, sources, retained: match?.id, selected: !!match, outside, reason }
}

export function describeGroup(
  group: ReturnType<typeof prepareGroups>[number],
  items: Item[],
  range: Span,
  confirmed: boolean,
) {
  const kept = items.filter((item) => group.candidates.some((c) => overlaps(c.item, item)))
  const candidates = group.candidates.map((entry) => assessCandidate(entry, kept, range, group))
  const sources = group.sources.map((name) => {
    const entries = candidates.filter(({ sources }) => sources.includes(name))
    const selected = entries.every((entry) => entry.selected)
    return {
      name,
      entries,
      selected,
      partial: !selected && entries.some((entry) => entry.selected),
      reason: entries.find((entry) => entry.reason)?.reason,
    }
  })
  const retained = new Set(candidates.map((entry) => entry.retained))
  const modified = kept.filter((item) => !retained.has(item.id))
  const summary = kept.length ? '已保留 ' + kept.length + ' 条' : '已舍弃'
  return {
    ...group,
    candidates,
    sources,
    confirmed,
    kept,
    modified,
    summary: confirmed ? summary : undefined,
    canConfirm: !!kept.length,
  }
}

export type GroupView = ReturnType<typeof describeGroup>

export function affectedGroups(group: GroupView, groups: GroupView[]) {
  const conflicts = new Set(group.modified.map((item) => item.id))
  return groups.filter(
    (other) =>
      other.id !== group.id &&
      other.confirmed &&
      other.modified.some((item) => conflicts.has(item.id)),
  )
}

export function originalKey(item: Segment) {
  return JSON.stringify([item.start, item.end, item.labels])
}

export function originalRows(submissions: Comparison['submissions']) {
  const rows = new Map<string, { item: Segment; sources: string[] }>()
  for (const { source, items } of submissions) {
    for (const item of items) {
      const key = originalKey(item)
      const row = rows.get(key)
      if (row) row.sources.push(source)
      else rows.set(key, { item, sources: [source] })
    }
  }
  return [...rows.values()].sort(byPosition)
}

export function asWorkbenchCopy(copy: ReviewCopy): DocumentCopy {
  const { submissions, groups, confirmed, editingBase, ...common } = copy
  return {
    ...common,
    canWithdraw: false,
    review: { confirmed, editingBase },
    comparison: { submissions, groups },
  }
}
