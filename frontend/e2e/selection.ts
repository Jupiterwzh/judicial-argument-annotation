import type { Page } from '@playwright/test'

export async function locateText(page: Page, text: string, last = false) {
  return page.locator('#source').evaluate(
    (source, { text, last }) => {
      const content = source.textContent!
      const start = last ? content.lastIndexOf(text) : content.indexOf(text)
      if (start === -1) throw new Error('未找到原文：' + text)
      const range = document.createRange()
      const nodes = document.createTreeWalker(source, NodeFilter.SHOW_TEXT)
      let offset = 0
      for (let node = nodes.nextNode(); node; node = nodes.nextNode()) {
        const next = offset + node.textContent!.length
        if (offset <= start && start < next) range.setStart(node, start - offset)
        if (start + text.length <= next) {
          range.setEnd(node, start + text.length - offset)
          break
        }
        offset = next
      }
      const scroll = source.closest('.paper-scroll')!
      scroll.scrollTop +=
        range.getBoundingClientRect().top - scroll.getBoundingClientRect().top - 120
      const rects = [...range.getClientRects()]
      const first = rects[0]
      const end = rects.at(-1)!
      return {
        x1: first.left + 2,
        y1: first.top + first.height / 2,
        x2: end.right - 2,
        y2: end.top + end.height / 2,
      }
    },
    { text, last },
  )
}

export async function draw(page: Page, text: string, last = false) {
  const coordinates = await locateText(page, text, last)
  await page.mouse.move(coordinates.x1, coordinates.y1)
  await page.mouse.down()
  await page.mouse.move(coordinates.x2, coordinates.y2, { steps: 10 })
  await page.mouse.up()
}

export async function dragEdge(page: Page, edge: 'start' | 'end', text: string) {
  const { x1, y1, x2, y2 } = await locateText(page, text)
  const handle = page.locator(`[data-edge="${edge}"]`)
  await handle.hover()
  await page.mouse.down()
  await page.mouse.move(edge === 'start' ? x1 : x2, edge === 'start' ? y1 : y2, { steps: 12 })
}

export async function resize(page: Page, edge: 'start' | 'end', text: string) {
  await dragEdge(page, edge, text)
  await page.mouse.up()
}
