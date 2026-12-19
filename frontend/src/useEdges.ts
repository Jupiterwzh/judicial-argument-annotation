import { onBeforeUnmount, onMounted, ref, shallowRef, watch, type Ref } from 'vue'
import { overlaps } from './core/annotations'
import type { Item, Span, Workbench } from './core'

type Edge = 'start' | 'end'
type Drag = { pointer: number; edge: Edge; item: Item; x: number; y: number }
type Handle = { edge: Edge; left: number; top: number; height: number }

// DOM 以 UTF-16 码元计数，草稿以全文码点计数。
function position(source: HTMLElement, x: number, y: number, origin: number) {
  const box = source.getBoundingClientRect()
  if (y < box.top || y > box.bottom || x < box.left - 12 || x > box.right + 12) return
  x = Math.min(Math.max(x, box.left + 1), box.right - 1)
  const caret = document.caretPositionFromPoint?.(x, y)
  const fallback = caret ? null : document.caretRangeFromPoint?.(x, y)
  const node = caret?.offsetNode ?? fallback?.startContainer
  if (!node || !source.contains(node)) return
  const before = document.createRange()
  before.selectNodeContents(source)
  before.setEnd(node, caret?.offset ?? fallback!.startOffset)
  return origin + Array.from(before.toString()).length
}

function previewRects(source: HTMLElement, span: Span) {
  const range = document.createRange()
  for (const element of source.querySelectorAll<HTMLElement>('[data-start]')) {
    const start = Number(element.dataset.start)
    if (start >= span.end) break
    const text = element.firstChild!
    const points = Array.from(text.textContent!)
    if (start + points.length <= span.start) continue
    if (span.start >= start) range.setStart(text, points.slice(0, span.start - start).join('').length)
    if (span.end <= start + points.length) {
      range.setEnd(text, points.slice(0, span.end - start).join('').length)
      break
    }
  }
  return [...range.getClientRects()].filter(rect => rect.width > 0)
}

export function useEdges(w: Workbench, source: Ref<HTMLElement | undefined>, scroll: Ref<HTMLElement | undefined>,
                         enabled: () => boolean, notify: (dragging: boolean) => void) {
  const drag = shallowRef<Drag>()
  const handles = shallowRef<Handle[]>([])
  const highlights = shallowRef<DOMRect[]>([])
  const invalid = ref(false)
  let target: Span | undefined
  let frame = 0

  // 预览层独立于原文，避免命题序号随边界移动，导致指针下的字符重新排版。
  function paint() {
    const element = source.value
    const mark = element?.querySelector('.selected')
    if (!enabled() || !mark || !element) {
      handles.value = []
      highlights.value = []
      return
    }
    const box = element.getBoundingClientRect()
    const rects = target ? previewRects(element, target) : []
    highlights.value = rects.map(r => new DOMRect(r.left - box.left, r.top - box.top, r.width, r.height))
    const lines = rects.length ? rects : [...mark.getClientRects()]
    if (!lines.length) return
    const first = lines[0]
    const last = lines.at(-1)!
    handles.value = [
      { edge: 'start', left: first.left - box.left, top: first.top - box.top, height: first.height },
      { edge: 'end', left: last.right - box.left, top: last.top - box.top, height: last.height },
    ]
  }

  function begin(event: PointerEvent, edge: Edge) {
    const item = w.items.find(i => i.id === w.selectedId)
    if (!enabled() || !item || drag.value || event.button !== 0 || !event.isPrimary) return
    window.getSelection()?.removeAllRanges()
    const handle = event.currentTarget as HTMLElement
    handle.setPointerCapture(event.pointerId)
    drag.value = { pointer: event.pointerId, edge, item, x: event.clientX, y: event.clientY }
    notify(true)
  }

  function move(event: PointerEvent) {
    const current = drag.value
    if (!current || current.pointer !== event.pointerId) return
    if (Math.hypot(event.clientX - current.x, event.clientY - current.y) < 3 && !target) return
    cancelAnimationFrame(frame)
    update(event.clientX, event.clientY)
  }

  function update(x: number, y: number) {
    if (!drag.value || !source.value || !scroll.value) return
    const { item, edge } = drag.value
    const viewport = scroll.value.getBoundingClientRect()
    const dy = Math.min(0, y - viewport.top - 26) + Math.max(0, y - viewport.bottom + 26)
    if (dy && x >= viewport.left && x <= viewport.right) {
      const top = scroll.value.scrollTop
      scroll.value.scrollTop += Math.max(-18, Math.min(18, dy / 3))
      if (scroll.value.scrollTop !== top) frame = requestAnimationFrame(() => update(x, y))
    }
    const point = position(source.value, x, Math.min(viewport.bottom - 1, Math.max(viewport.top + 1, y)), w.range.start)
    const candidate = { start: item.start, end: item.end, [edge]: point }
    target = point !== undefined && candidate.start < candidate.end ? candidate : undefined
    invalid.value = !target || w.items.some(i => i.id !== item.id && overlaps(i, candidate))
    paint()
  }

  function cancel() {
    if (!drag.value) return
    cancelAnimationFrame(frame)
    target = undefined
    drag.value = undefined
    invalid.value = false
    notify(false)
    paint()
  }

  function release(event: PointerEvent) {
    if (drag.value?.pointer !== event.pointerId) return
    const { item } = drag.value
    const span = target
    cancel()
    if (span && enabled() && item.id === w.selectedId) w.redraw(item.id, span.start, span.end)
  }

  function escape(event: KeyboardEvent) {
    if (event.key !== 'Escape' || !drag.value) return
    event.stopImmediatePropagation()
    cancel()
  }

  const observer = new ResizeObserver(paint)
  watch([enabled, () => w.selectedId, () => w.items], () => {
    cancel()
    paint()
  }, { flush: 'post' })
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
  return { drag, handles, highlights, invalid, begin, move, release, cancel, paint }
}
