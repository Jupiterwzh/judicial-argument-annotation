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
