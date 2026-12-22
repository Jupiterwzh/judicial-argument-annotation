import type { Point } from './graph/layout'

type Size = { width: number; height: number }
type Bounds = Size & { left: number; top: number }

function clamp(value: number, low: number, high: number) {
  return Math.max(low, Math.min(value, high))
}

export function editorPosition(
  board: Bounds,
  panel: Size,
  viewport: Size,
  anchor?: Point,
  moved?: Point,
): Point {
  const margin = 8
  const gap = 12
  const maxX = viewport.width - panel.width - margin
  const maxY = viewport.height - panel.height - margin
  if (moved) return { x: clamp(moved.x, margin, maxX), y: clamp(moved.y, margin, maxY) }

  const center = board.left + board.width / 2
  const bottom = board.top + board.height
  let x = center - panel.width / 2
  let y = bottom - panel.height - gap
  if (anchor) {
    x = anchor.x < center ? anchor.x + gap : anchor.x - panel.width - gap
    y =
      anchor.y + gap + panel.height <= Math.min(bottom, viewport.height - margin)
        ? anchor.y + gap
        : anchor.y - panel.height - gap
  } else if (bottom < viewport.height / 2) {
    // 窄屏滚到下方列表时，给列表留出可继续点选的空间。
    y = Math.max(bottom - panel.height, margin)
  } else if (board.width >= viewport.width - 2 * margin) {
    y = maxY
  }
  return {
    x: clamp(clamp(x, board.left, board.left + board.width - panel.width), margin, maxX),
    y: clamp(y, margin, maxY),
  }
}
