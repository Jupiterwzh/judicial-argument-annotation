import { expect, it } from 'vitest'
import { editorPosition } from './editorPosition'

const board = { left: 340, top: 120, width: 700, height: 620 }
const panel = { width: 500, height: 190 }
const viewport = { width: 1366, height: 768 }

it('图上新建贴近连接点，空间不足时翻到上方，并避开两侧列表', () => {
  const upper = editorPosition(board, panel, viewport, { x: 365, y: 150 })
  expect(upper.x).toBeGreaterThan(365)
  expect(upper.y).toBeGreaterThan(150)
  const lower = editorPosition(board, panel, viewport, { x: 700, y: 650 })
  expect(lower.x).toBeGreaterThanOrEqual(board.left)
  expect(lower.y + panel.height).toBeLessThan(650)
})

it('未指定连接点时靠画布下方居中，窄屏时利用画布下方的空余空间', () => {
  const initial = editorPosition(board, panel, viewport)
  expect(initial.x).toBe(board.left + (board.width - panel.width) / 2)
  expect(initial.y + panel.height).toBeLessThanOrEqual(board.top + board.height)
  const mobile = { left: 8, top: 160, width: 374, height: 370 }
  const narrow = editorPosition(mobile, { width: 374, height: 220 }, { width: 390, height: 844 })
  expect(narrow.y).toBeGreaterThanOrEqual(mobile.top + mobile.height)
})

it('拖动可离开画布，更换参数时保留位置，窗口变小或校验区变高时仍能看全浮窗', () => {
  const moved = { x: 48, y: 562 }
  const anchor = { x: 540, y: 320 }
  expect(editorPosition(board, panel, viewport, anchor, moved)).toEqual(moved)
  const resized = editorPosition(
    board,
    { ...panel, height: 350 },
    { width: 540, height: 480 },
    anchor,
    moved,
  )
  expect(resized.x + panel.width).toBeLessThan(540)
  expect(resized.y + 350).toBeLessThan(480)
  const outside = editorPosition(board, panel, viewport, undefined, { x: -400, y: -200 })
  expect(outside.x).toBeGreaterThan(0)
  expect(outside.y).toBeGreaterThan(0)
})
