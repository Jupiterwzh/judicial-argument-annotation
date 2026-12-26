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

function proposals(group: Group, sources: string[], span: Span): Proposal[] {
  const plans = new Map<string, Proposal>()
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

function sharedItems(plans: Proposal[]) {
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

export function sameItem(a: Segment, b: Segment) {
  return a.start === b.start && a.end === b.end && a.labels.join('/') === b.labels.join('/')
}

function difference({ candidates }: Group) {
  if (candidates.length === 1) return '部分提交'
  const first = candidates[0].item
  const boundsDiffer = candidates.some(
    ({ item }) => item.start !== first.start || item.end !== first.end,
  )
  if (!boundsDiffer) return '标签不同'
  return candidates.some(({ item }) => item.labels.at(-1) !== first.labels.at(-1))
    ? '范围和标签不同'
    : '范围不同'
}

export function prepareGroups({ submissions, groups }: Comparison, points: string[]) {
  const sources = submissions.map(({ source }) => source)
  return groups.map((group) => {
    const span = envelope(group.candidates.map(({ item }) => item))
    const plans = proposals(group, sources, span)
    const shared = sharedItems(plans)
    return {
      ...group,
      span,
      text: points.slice(span.start, span.end).join(''),
      difference: difference(group),
      total: sources.length,
      plans,
      shared,
      sharedNumbers: new Map(shared.map(({ item }, i) => [item.id, i + 1])),
    }
  })
}

function assessCandidate(item: Segment, kept: Segment[], range: Span, group: Group) {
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
  return { item, retained: match?.id, selected: !!match, outside, reason }
}

export function assessChoice(entries: ReturnType<typeof assessCandidate>[]) {
  const retained: string[] = []
  const additions: Segment[] = []
  let reason = ''
  for (const entry of entries) {
    if (entry.retained !== undefined) {
      retained.push(entry.retained)
      continue
    }
    if (entry.outside) reason = entry.reason
    else if (entry.reason) reason ||= entry.reason
    else if (additions.some((other) => overlaps(other, entry.item))) reason ||= '所选片段互相重叠'
    additions.push(entry.item)
  }
  return { selected: !additions.length, retained, additions, reason }
}

export function describeGroup(
  group: ReturnType<typeof prepareGroups>[number],
  items: Item[],
  range: Span,
  confirmed: boolean,
) {
  const { plans, ...details } = group
  const kept = items.filter((item) => group.candidates.some((c) => overlaps(c.item, item)))
  const entries = group.candidates.map(({ item }) => assessCandidate(item, kept, range, group))
  const choices = new Map(entries.map((entry) => [entry.item.id, entry]))
  const retained = entries.flatMap((entry) => entry.retained ?? [])
  const modified = kept.filter((item) => !retained.includes(item.id))
  const options = plans.map((plan) => ({
    plan,
    ...assessChoice(plan.items.map((item) => choices.get(item.id)!)),
  }))
  const match = options.find(({ plan, selected }) => selected && plan.items.length === kept.length)
  const summary = !kept.length
    ? '已舍弃'
    : match
      ? '已采纳方案 ' + match.plan.name
      : '自定义保留 ' + kept.length + ' 条'
  return {
    ...details,
    confirmed,
    kept,
    modified,
    options,
    choices,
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

export function asWorkbenchCopy(copy: ReviewCopy): DocumentCopy {
  const { submissions, groups, confirmed, editingBase, ...common } = copy
  return {
    ...common,
    canWithdraw: false,
    review: { confirmed, editingBase },
    comparison: { submissions, groups },
  }
}
