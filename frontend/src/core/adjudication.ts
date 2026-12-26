import { inside, overlaps } from './annotations'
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
  legacyCoverage?: boolean
  legacyConfirmation?: boolean
  supportsEditingBase?: boolean
  submissions: { source: string; range: Span; items: Segment[] }[]
  groups: Group[]
}

export interface Proposal {
  name: string
  sources: string[]
  items: Segment[]
  span: Span
}

function proposalName(index: number): string {
  const prefix = index < 26 ? '' : proposalName(Math.floor(index / 26) - 1)
  return prefix + String.fromCharCode(65 + (index % 26))
}

export function proposals(group: Group, sources: string[]): Proposal[] {
  const plans = new Map<string, Proposal>()
  const span = envelope(group.candidates.map(({ item }) => item))
  for (const source of sources) {
    const items = group.candidates
      .filter((candidate) => candidate.sources.includes(source))
      .map((candidate) => candidate.item)
      .sort((a, b) => a.start - b.start)
    if (!items.length) continue
    const key = JSON.stringify(items.map((item) => item.id))
    const plan = plans.get(key)
    if (plan) plan.sources.push(source)
    else plans.set(key, { name: proposalName(plans.size), sources: [source], items, span })
  }
  return [...plans.values()]
}

export function sharedItems(plans: Proposal[]) {
  const entries = new Map<string, { item: Segment; names: string[] }>()
  for (const { name, items } of plans) {
    for (const item of items) {
      const entry = entries.get(item.id)
      if (entry) entry.names.push(name)
      else entries.set(item.id, { item, names: [name] })
    }
  }
  return [...entries.values()]
    .filter((entry) => entry.names.length > 1)
    .sort((a, b) => a.item.start - b.item.start)
}

export type ReviewCopy = Omit<DocumentCopy, 'canWithdraw' | 'review' | 'comparison'> &
  Pick<Comparison, 'groups' | 'submissions' | 'legacyCoverage'> & {
    confirmed: string[]
    editingBase?: Review['editingBase'] | null
    rangeConfirmed?: boolean
  }

export function rangeNoticeKey(doc: DocumentCopy) {
  if (!doc.comparison || doc.submitted) return
  const ranges = doc.comparison.submissions.map(({ range }) => [range.start, range.end])
  if (ranges.every(([start, end]) => start === ranges[0][0] && end === ranges[0][1])) return
  return 'adjudication.rangeNotice.' + JSON.stringify([doc.id, doc.binding, ranges])
}

export function envelope(spans: Span[]) {
  return {
    start: Math.min(...spans.map((span) => span.start)),
    end: Math.max(...spans.map((span) => span.end)),
  }
}

export function sameItem(a: Segment, b: Segment) {
  return a.start === b.start && a.end === b.end && a.labels.join('/') === b.labels.join('/')
}

export function assessChoice(
  candidates: Segment[],
  items: Segment[],
  range: Span,
  groups: Group[],
) {
  const retained: string[] = []
  const additions: Segment[] = []
  let reason = ''
  for (const candidate of candidates) {
    const match = items.find((item) => sameItem(item, candidate))
    if (match) {
      retained.push(match.id)
      continue
    }
    const conflict = items.find((item) => overlaps(item, candidate))
    if (!inside(candidate, range))
      reason = '「' + candidate.text + '」超出裁判理由范围，请先调整范围'
    else if (conflict) {
      const original = groups.some((group) =>
        group.candidates.some(({ item }) => sameItem(conflict, item)),
      )
      reason ||=
        '与已保留的「' +
        conflict.text +
        '」冲突，' +
        (original ? '请先移除该条目' : '请先确认全部分歧，在裁定结果中调整该片段，再改判本组')
    } else if (additions.some((other) => overlaps(other, candidate))) reason ||= '所选片段互相重叠'
    additions.push(candidate)
  }
  return { selected: !additions.length, retained, additions, reason }
}

export function originalRows(submissions: Comparison['submissions']) {
  const rows = new Map<string, { item: Segment; sources: string[] }>()
  for (const { source, items } of submissions) {
    for (const item of items) {
      const key = JSON.stringify([item.start, item.end, item.labels])
      const row = rows.get(key)
      if (row) row.sources.push(source)
      else rows.set(key, { item, sources: [source] })
    }
  }
  return [...rows.values()].sort((a, b) => a.item.start - b.item.start)
}

export function decisionSummary(plans: Proposal[], kept: Segment[]) {
  if (!kept.length) return '已舍弃'
  const match = plans.find(
    (plan) =>
      plan.items.length === kept.length &&
      plan.items.every((item) => kept.some((other) => sameItem(item, other))),
  )
  return match ? '已采纳方案 ' + match.name : '自定义保留 ' + kept.length + ' 条'
}

export function affects(group: Group, item: Segment) {
  return group.candidates.some(
    (candidate) => candidate.item.id === item.id || overlaps(candidate.item, item),
  )
}

export function asWorkbenchCopy(copy: ReviewCopy): DocumentCopy {
  const { submissions, groups, legacyCoverage, rangeConfirmed, confirmed, editingBase, ...common } =
    copy
  return {
    ...common,
    canWithdraw: false,
    review: { confirmed, ...(editingBase && { editingBase }) },
    comparison: {
      submissions,
      groups,
      legacyCoverage,
      legacyConfirmation: rangeConfirmed !== undefined,
      supportsEditingBase: editingBase !== undefined,
    },
  }
}
