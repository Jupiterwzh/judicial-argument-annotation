import type { Draft, Issue, Label, Segment, Span } from './api'

export interface Item extends Segment {
  label: string
  number: number | null
  complete: boolean
}

export function sourceSegments(text: string, range: Span, items: Item[], full: boolean) {
  const points = Array.from(text)
  const parts: { start: number; text: string; item?: Item; outside?: boolean }[] = []
  let start = full ? 0 : range.start
  function gap(end: number, outside = false) {
    if (end > start) parts.push({ start, text: points.slice(start, end).join(''), outside })
    start = end
  }
  gap(range.start, true)
  for (const item of items) {
    gap(item.start)
    parts.push({ start, text: item.text, item })
    start = item.end
  }
  gap(range.end)
  if (full) gap(points.length, true)
  return parts
}

export function inside(span: Span, range: Span) {
  return (
    Number.isInteger(span.start) &&
    Number.isInteger(span.end) &&
    range.start <= span.start &&
    span.start < span.end &&
    span.end <= range.end
  )
}

export function overlaps(a: Span, b: Span) {
  return a.start < b.end && b.start < a.end
}

export function labelGroups(labels: Label[], path: string[]) {
  return [null, ...path]
    .map((parent) => labels.filter((label) => label.parent === parent))
    .filter((group) => group.length)
}

export function labelPath(labels: Label[], code: string): string[] | null {
  const path: string[] = []
  if (!code) return path
  let key: string | null = code
  while (key !== null) {
    const entry: Label | undefined = labels.find((label) => label.code === key)
    if (!entry || path.includes(entry.code)) return null
    path.unshift(entry.code)
    key = entry.parent
  }
  return path
}

export function describe(segments: Segment[], labels: Label[]): Item[] {
  let number = 0
  return [...segments]
    .sort((a, b) => a.start - b.start)
    .map((segment) => {
      const label = segment.labels.at(-1) ?? ''
      const node = labels.find((option) => option.code === label)
      const expected = labelPath(labels, label)
      const complete =
        !!node?.terminal &&
        expected?.length === segment.labels.length &&
        expected.every((code, i) => code === segment.labels[i])
      return { ...segment, label, complete, number: node?.proposition === false ? null : ++number }
    })
}

export function validate(
  range: Draft['range'],
  items: Item[],
  points: string[],
  ranges = [range],
): Issue[] {
  const issues: Issue[] = []
  if (!inside(range, { start: 0, end: points.length })) issues.push({ message: '裁判理由范围无效' })
  if (!items.some((item) => item.number !== null)) issues.push({ message: '至少需要一个命题' })
  const seen = new Set<string>()
  let previousEnd = 0
  for (const item of items) {
    const { start, end, id, text, complete } = item
    if (!id || seen.has(id)) issues.push({ id, message: '片段标识缺失或重复' })
    seen.add(id)
    if (points.slice(start, end).join('') !== text) {
      issues.push({ id, message: '无法在裁判理由中定位片段' })
    } else if (!ranges.some((span) => inside(item, span)))
      issues.push({ id, message: '越界或跨越间隙' })
    if (start < previousEnd) issues.push({ id, message: '与前面的片段重叠' })
    previousEnd = Math.max(previousEnd, end)
    if (!complete) issues.push({ id, message: '请补全标签' })
  }
  return issues
}
