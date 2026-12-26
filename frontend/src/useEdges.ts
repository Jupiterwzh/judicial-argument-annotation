import { onBeforeUnmount, onMounted, ref, shallowRef, watch, type Ref } from 'vue'
import type { Item, Span } from './core'

type Edge = 'start' | 'end'
type Drag = { pointer: number; edge: Edge; x: number; y: number }
type Handle = { edge: Edge; left: number; top: number; height: number }
export interface EdgeTarget {
  kind: 'item' | 'range'
  span: Span
  origin: number
  invalid: (span: Span) => boolean
  commit: (span: Span) => void
}

// DOM 以 UTF-16 码元计数，草稿以全文码点计数。
function caretAt(source: HTMLElement, x: number, y: number, origin: number) {
  const caret = document.caretPositionFromPoint?.(x, y)
  const fallback = caret ? null : document.caretRangeFromPoint?.(x, y)
  const node = caret?.offsetNode ?? fallback?.startContainer
  if (!node || !source.contains(node)) return
  const before = document.createRange()
  before.selectNodeContents(source)
  before.setEnd(node, caret?.offset ?? fallback!.startOffset)
  return { at: origin + Array.from(before.toString()).length, node, offset: before.endOffset }
}

export function splitPoint(source: HTMLElement, item: Item, x: number, y: number, origin: number) {
  const caret = caretAt(source, x, y, origin)
  if (!caret || caret.at <= item.start || caret.at >= item.end || !(caret.node instanceof Text))
    return
  const { node, offset, at } = caret
  const range = document.createRange()
  const left = Array.from(node.data.slice(0, offset)).at(-1)
  const right = node.data.codePointAt(offset)
  // 软换行时取更靠近指针的一行。
  range.setStart(node, offset - (left?.length ?? 0))
  range.setEnd(node, offset)
  const previous = range.getBoundingClientRect()
  range.setStart(node, offset)
  range.setEnd(node, offset + (right === undefined ? 0 : String.fromCodePoint(right).length))
  const next = range.getBoundingClientRect()
  const distance = (r: DOMRect) => Math.abs(r.top + r.height / 2 - y)
  const line =
    right === undefined || (left && distance(previous) < distance(next)) ? previous : next
  const box = source.getBoundingClientRect()
  return {
    at,
    left: (line === previous ? line.right : line.left) - box.left,
    top: line.top - box.top,
    height: line.height,
  }
}

function position(source: HTMLElement, x: number, y: number, origin: number) {
  const box = source.getBoundingClientRect()
  if (y < box.top || y > box.bottom || x < box.left - 12 || x > box.right + 12) return
  return caretAt(source, Math.min(Math.max(x, box.left + 1), box.right - 1), y, origin)?.at
}

/** 按全文码点取可见原文区间，每行返回一个视口坐标矩形。 */
export function spanRects(source: HTMLElement, span: Span) {
  const range = document.createRange()
  for (const element of source.querySelectorAll<HTMLElement>('[data-start]')) {
    const start = Number(element.dataset.start)
    if (start >= span.end) break
    const text = element.firstChild!
    const points = Array.from(text.textContent!)
    if (start + points.length <= span.start) continue
    if (span.start === start) range.setStartBefore(element)
    else if (span.start > start)
      range.setStart(text, points.slice(0, span.start - start).join('').length)
    if (span.end <= start + points.length) {
      if (span.end === start + points.length) range.setEndAfter(element)
      else range.setEnd(text, points.slice(0, span.end - start).join('').length)
      break
    }
  }
  // 同一行可同时包含序号、片段及其文本节点，不能在每个矩形上重复画框。
  const lines: DOMRect[] = []
  for (const rect of range.getClientRects()) {
    if (!rect.width) continue
    const last = lines.at(-1)
    if (last && rect.top < last.bottom && rect.bottom > last.top) {
      last.width = Math.max(last.right, rect.right) - last.left
    } else if (!last || rect.top >= last.bottom) {
      lines.push(rect)
    }
  }
  return lines
}

export function useEdges(
  source: Ref<HTMLElement | undefined>,
  scroll: Ref<HTMLElement | undefined>,
  active: Ref<EdgeTarget | undefined>,
  notify: (dragging: boolean) => void,
) {
  const drag = shallowRef<Drag>()
  const handles = shallowRef<Handle[]>([])
  const highlights = shallowRef<DOMRect[]>([])
  const invalid = ref(false)
  const target = shallowRef<Span>()
  let hitMap: HTMLElement | undefined
  let frame = 0

  function paint() {
    const element = source.value
    if (!active.value || !element) {
      handles.value = []
      highlights.value = []
      return
    }
    const box = element.getBoundingClientRect()
    const adjusting = active.value.kind === 'range'
    const span = target.value ?? (adjusting ? active.value.span : undefined)
    const rects = span ? spanRects(element, span) : []
    const padding = adjusting ? 4 : 0
    highlights.value = rects.map(
      (r) =>
        new DOMRect(r.left - box.left, r.top - box.top - padding, r.width, r.height + 2 * padding),
    )
    const lines = span ? rects : element.querySelector('.selected')?.getClientRects()
    if (!lines?.length) {
      handles.value = []
      return
    }
    const first = lines[0]
    const last = lines[lines.length - 1]
    handles.value = [
      {
        edge: 'start',
        left: first.left - box.left,
        top: first.top - box.top,
        height: first.height,
      },
      { edge: 'end', left: last.right - box.left, top: last.top - box.top, height: last.height },
    ]
  }

  function begin(event: PointerEvent, edge: Edge) {
    if (!active.value || drag.value || event.button !== 0 || !event.isPrimary) return
    window.getSelection()?.removeAllRanges()
    const handle = event.currentTarget as HTMLElement
    handle.setPointerCapture(event.pointerId)
    // 编号随起点移动会引起换行。用拖动前的排版命中字符，避免相同指针坐标反复切换起点。
    if (edge === 'start' && active.value.kind === 'item' && source.value) {
      hitMap = source.value.cloneNode(true) as HTMLElement
      hitMap.removeAttribute('id')
      hitMap.setAttribute('aria-hidden', 'true')
      hitMap.classList.add('drag-map')
      source.value.after(hitMap)
    }
    drag.value = { pointer: event.pointerId, edge, x: event.clientX, y: event.clientY }
    notify(true)
  }

  function move(event: PointerEvent) {
    const current = drag.value
    if (!current || current.pointer !== event.pointerId) return
    if (Math.hypot(event.clientX - current.x, event.clientY - current.y) < 3 && !target.value)
      return
    cancelAnimationFrame(frame)
    update(event.clientX, event.clientY)
  }

  function update(x: number, y: number) {
    if (!drag.value || !source.value || !scroll.value || !active.value) return
    const { edge } = drag.value
    const viewport = scroll.value.getBoundingClientRect()
    const dy = Math.min(0, y - viewport.top - 26) + Math.max(0, y - viewport.bottom + 26)
    if (dy && x >= viewport.left && x <= viewport.right) {
      const top = scroll.value.scrollTop
      scroll.value.scrollTop += Math.max(-18, Math.min(18, dy / 3))
      if (scroll.value.scrollTop !== top) frame = requestAnimationFrame(() => update(x, y))
    }
    const point = position(
      hitMap ?? source.value,
      x,
      Math.min(viewport.bottom - 1, Math.max(viewport.top + 1, y)),
      active.value.origin,
    )
    const candidate = point === undefined ? undefined : { ...active.value.span, [edge]: point }
    target.value = candidate && candidate.start < candidate.end ? candidate : undefined
    invalid.value = !target.value || active.value.invalid(target.value)
  }

  function cancel() {
    if (!drag.value) return
    cancelAnimationFrame(frame)
    hitMap?.remove()
    hitMap = undefined
    target.value = undefined
    drag.value = undefined
    invalid.value = false
    notify(false)
  }

  function release(event: PointerEvent) {
    if (drag.value?.pointer !== event.pointerId) return
    const span = target.value
    cancel()
    if (span) active.value?.commit(span)
  }

  function escape(event: KeyboardEvent) {
    if (event.key !== 'Escape' || !drag.value) return
    event.stopImmediatePropagation()
    cancel()
  }

  const observer = new ResizeObserver(paint)
  watch(target, paint, { flush: 'post' })
  watch(
    active,
    () => {
      cancel()
      paint()
    },
    { flush: 'post' },
  )
  onMounted(() => {
    observer.observe(source.value!)
    window.addEventListener('blur', cancel)
    window.addEventListener('keydown', escape, true)
  })
  onBeforeUnmount(() => {
    cancel()
    observer.disconnect()
    window.removeEventListener('blur', cancel)
    window.removeEventListener('keydown', escape, true)
  })
  return { drag, target, handles, highlights, invalid, begin, move, release, cancel, paint }
}
