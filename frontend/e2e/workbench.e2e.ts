import { randomUUID } from 'node:crypto'
import { expect, test as base, type Page } from '@playwright/test'
import type { DocumentCopy, Summary } from '../src/core'

// 只接受空白演示文书。清理使用测试实际写入的版本，避免覆盖并发编辑。
const test = base.extend<{ sample: DocumentCopy[] }>({
  sample: async ({ request, context }, use) => {
    const summaries: Summary[] = await (await request.get('/api/documents')).json()
    const sample: DocumentCopy[] = await Promise.all(summaries.map(async entry =>
      (await request.get('/api/documents/' + entry.id)).json()))
    expect(sample.map(d => d.title)).toEqual([
      expect.stringContaining('余某与徐某'), expect.stringContaining('陈某与林某'),
      expect.stringContaining('青禾公司与云川公司'),
    ])
    for (const doc of sample) {
      expect(doc.submitted).toBe(false)
      expect(doc.items).toHaveLength(0)
    }
    const written = new Map<string, DocumentCopy>()
    await context.route('**/api/documents/*/*', async route => {
      const url = new URL(route.request().url())
      const id = url.pathname.split('/').at(-2)!
      const original = sample.find(doc => doc.id === id)
      if (!original || route.request().postDataJSON().version > (written.get(id) ?? original).version) {
        return route.abort()
      }
      const response = await route.fetch()
      if (response.ok()) {
        const copy: DocumentCopy = await response.json()
        written.set(copy.id, copy)
      }
      await route.fulfill({ response })
    })
    try {
      await use(sample)
    } finally {
      for (const [id, copy] of written) {
        const original = sample.find(doc => doc.id === id)!
        const path = '/api/documents/' + id
        let version = copy.version
        if (copy.submitted) {
          const result = await request.post(path + '/withdraw', {
            headers: { 'Idempotency-Key': randomUUID() },
            data: { version, binding: copy.binding },
          })
          await expect(result).toBeOK()
          version = (await result.json()).version
        }
        const result = await request.put(path + '/draft', {
          headers: { 'Idempotency-Key': randomUUID() },
          data: { version, binding: copy.binding, range: original.range, items: [] },
        })
        await expect(result).toBeOK()
      }
    }
  },
})

async function draw(page: Page, text: string, last = false) {
  const coordinates = await page.locator('#source').evaluate((source, { text, last }) => {
    const span = [...source.querySelectorAll('span')].filter(el => el.textContent?.includes(text)).at(last ? -1 : 0)!
    const node = span.firstChild!
    const content = span.textContent!
    const start = last ? content.lastIndexOf(text) : content.indexOf(text)
    const range = document.createRange()
    range.setStart(node, start)
    range.setEnd(node, start + text.length)
    const scroll = source.closest('.paper-scroll')!
    scroll.scrollTop += range.getBoundingClientRect().top - scroll.getBoundingClientRect().top - 120
    const rects = [...range.getClientRects()]
    const first = rects[0]
    const end = rects.at(-1)!
    return { x1: first.left + 2, y1: first.top + first.height / 2,
      x2: end.right - 2, y2: end.top + end.height / 2 }
  }, { text, last })
  await page.mouse.move(coordinates.x1, coordinates.y1)
  await page.mouse.down()
  await page.mouse.move(coordinates.x2, coordinates.y2, { steps: 10 })
  await page.mouse.up()
}

const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' })

async function save(page: Page) {
  const response = page.waitForResponse(r => r.url().endsWith('/draft'))
  await button(page, '保存草稿').click()
  return (await response).status()
}

test('鼠标划选、标签补全、刷新恢复、提交后只读及撤回重交', async ({ page, sample }) => {
  await page.goto('/')
  await expect(page.locator('h1')).toHaveText(sample[0].title)
  const sentence = '依法成立的合同，自成立时生效。'
  await draw(page, sentence)
  const item = page.locator('article[data-id]')
  await expect(item).toContainText(sentence)
  await button(page, /一般规范判断/).click()
  await expect(item).toContainText('待补全')
  expect(await save(page)).toBe(200)
  await page.reload()
  await expect(item).toContainText('待补全')
  await item.click()
  await button(page, /法律条文/).click()
  await expect(item).toContainText('GM-L')
  await draw(page, '原告已依约提供劳务，')
  await button(page, /个别事实判断/).click()
  await expect(item.last()).toContainText('SF')
  if (process.env.WORKBENCH_SCREENSHOT) await page.screenshot({ path: process.env.WORKBENCH_SCREENSHOT })
  for (let attempt = 0; attempt < 2; attempt++) {
    await button(page, '提交标注').click()
    await button(page, '确认提交').click()
    await expect(page.getByText('只读模式')).toBeVisible()
    await draw(page, '本院不予支持。')
    await expect(item).toHaveCount(2)
    await button(page, '撤回提交').click()
    await button(page, '确认撤回').click()
    await expect(button(page, '提交标注')).toBeEnabled()
  }
})

test('切换长文、首尾互定位、切换后还原位置和标签', async ({ page, sample }) => {
  const open = async (i: number) => {
    await button(page, /切换文书/).click()
    await page.getByRole('dialog').getByText(sample[i].title).click()
    await expect(page.locator('h1')).toHaveText(sample[i].title)
  }
  await page.goto('/')
  await open(2)
  const first = '本案的争议焦点是各批次的实际交付数量、货物质量及相应价款。'
  const last = '云川公司已付部分应当抵扣，剩余货款应支付给青禾公司。'
  await draw(page, first)
  await button(page, /^IS\s*争议焦点/).click()
  await draw(page, last, true)
  await button(page, /个别规范判断/).click()
  await open(1)
  await open(2)
  const marks = page.locator('#source [data-id]')
  await expect(marks).toHaveText([first, last])
  await expect(marks.first()).toHaveAttribute('data-number', 'IS')
  await expect(marks.last()).toHaveAttribute('data-number', 'P1')
  for (const i of [1, 0]) {
    await page.locator('article .entry').nth(i).click()
    await expect(marks.nth(i)).toBeInViewport()
    await expect(marks.nth(i)).toHaveClass(/selected/)
  }
})

test('双窗口旧版本不能覆盖新草稿', async ({ page, context, sample }) => {
  const other = await context.newPage()
  for (const tab of [page, other]) {
    await tab.goto('/')
    await expect(tab.locator('h1')).toHaveText(sample[0].title)
  }
  const first = '依法成立的合同，自成立时生效。'
  const second = '当事人应当按照约定全面履行自己的义务。'
  await page.bringToFront()
  await draw(page, first)
  expect(await save(page)).toBe(200)
  await other.bringToFront()
  await draw(other, second)
  expect(await save(other)).toBe(409)
  await expect(other.getByRole('alert')).toContainText('当前修改未覆盖服务器内容')
  await expect(other.locator('article')).toContainText(second)
  await button(other, '加载最新版本').click()
  await button(other, '确认加载').click()
  await expect(other.locator('article')).toContainText(first)
  await other.close()
  await page.reload()
  await expect(page.locator('article')).toContainText(first)
})

test('重划、拆分、合并、撤销重做和个人范围越界保护', async ({ page, sample }) => {
  await page.goto('/')
  await expect(page.locator('h1')).toHaveText(sample[0].title)
  await draw(page, '依法成立的合同，')
  await button(page, /一般规范判断/).click()
  await button(page, /法律条文/).click()
  await button(page, '重划').click()
  await draw(page, '当事人应当按照约定全面履行自己的义务。')
  const item = page.locator('article[data-id]')
  await expect(item).toContainText('GM-L')
  await button(page, '拆分').click()
  await button(page, '照').click()
  await button(page, '确认拆分').click()
  await expect(item).toHaveCount(2)
  await button(page, '合并').click()
  await button(page, /向后合并/).click()
  await expect(item).toHaveCount(1)
  await button(page, '撤销').click()
  await expect(item).toHaveCount(2)
  await button(page, '重做').click()
  await expect(item).toHaveCount(1)
  await button(page, '调整范围').click()
  await draw(page, '依法成立的合同，自成立时生效。')
  await button(page, '应用范围').click()
  await expect(page.getByRole('alert')).toContainText('当事人应当按照约定')
  await expect(item).toHaveCount(1)
})
