import { inside, overlaps } from './annotations'
import type { DocumentCopy, Segment, Span } from './api'

export interface Review {
  ranges: Span[]
  rangeConfirmed: boolean
  confirmed: string[]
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

export function proposals(group: Group, sources: string[]): Proposal[] {
  const plans = new Map<string, Proposal>()
  const span = envelope(group.candidates.map(({ item }) => item))
  for (const source of sources) {
    const items = group.candidates
      .filter((candidate) => candidate.sources.includes(source))
      .map((candidate) => candidate.item)
      .sort((a, b) => a.start - b.start)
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

export type ReviewCopy = Omit<DocumentCopy, 'range' | 'canWithdraw' | 'review' | 'comparison'> &
  Comparison &
  Review

export function envelope(spans: Span[]) {
  return {
    start: Math.min(...spans.map((span) => span.start)),
    end: Math.max(...spans.map((span) => span.end)),
  }
}

export function mergeRanges(spans: Span[]) {
  const result: Span[] = []
  for (const span of [...spans].sort((a, b) => a.start - b.start)) {
    const last = result.at(-1)
    if (last && span.start <= last.end) last.end = Math.max(last.end, span.end)
    else result.push({ ...span })
  }
  return result
}

export function covers(ranges: Span[], span: Span) {
  return ranges.some((range) => inside(span, range))
}

export function sameItem(a: Segment, b: Segment) {
  return a.start === b.start && a.end === b.end && a.labels.join('/') === b.labels.join('/')
}

export function affects(group: Group, item: Segment) {
  return group.candidates.some(
    (candidate) => candidate.item.id === item.id || overlaps(candidate.item, item),
  )
}

export function asWorkbenchCopy(copy: ReviewCopy): DocumentCopy {
  const { submissions, groups, ranges, rangeConfirmed, confirmed, ...common } = copy
  return {
    ...common,
    canWithdraw: false,
    range: envelope(ranges),
    review: { ranges, rangeConfirmed, confirmed },
    comparison: { submissions, groups },
  }
}
