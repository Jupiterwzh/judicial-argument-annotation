import { expect, test, type Page } from '@playwright/test'
import type { ReviewCopy } from '../src/core/adjudication'
import { draw, locateText, resize } from './selection'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const dispute = (page: Page, id: string) => page.locator('article[data-group="' + id + '"]')
const unmarked = '根据原告提交的欠条、微信转账记录可以认定，'

async function discardAll(page: Page, copy: ReviewCopy) {
  for (const { id } of copy.groups) {
    await dispute(page, id).getByRole('button', { name: '全部舍弃' }).click()
  }
  await expect(button(page, '分歧比对')).toHaveAttribute('aria-pressed', 'true')
  await expect(button(page, '拆分')).toBeEnabled()
}

async function screenshot(page: Page, path?: string) {
  if (path) await page.screenshot({ path, animations: 'disabled' })
}

async function expectGroupNumbers(page: Page, copy: ReviewCopy, confirmed: string[] = []) {
  const source = page.locator('#source')
  const { start, end } = copy.range
  const selected = await source.evaluate((element) => {
    const selection = window.getSelection()!
    selection.selectAllChildren(element)
    const text = selection.toString()
    selection.removeAllRanges()
    return text
  })
  expect(selected).toBe(Array.from(copy.text).slice(start, end).join(''))
  const numbers = await source.evaluate((element) =>
    [...element.querySelectorAll('[data-group-number]')].map((marker) => {
      const before = document.createRange()
      before.selectNodeContents(element)
      before.setEndBefore(marker)
      return [getComputedStyle(marker, '::before').content, Array.from(before.toString()).length]
    }),
  )
  expect(numbers).toEqual(
    copy.groups.flatMap(({ id, candidates }, index) =>
      confirmed.includes(id)
        ? []
        : [
            [
              '"' + (index + 1) + '"',
              Math.min(...candidates.map(({ item }) => item.start)) - start,
            ],
          ],
    ),
  )
}

async function openReview(page: Page, id: string) {
  const path = '/api/adjudications/' + id
  async function read(): Promise<ReviewCopy> {
    const response = await page.request.get(path)
    await expect(response).toBeOK()
    return response.json()
  }
  const initial = await read()
  expect(initial).toMatchObject({
    id,
    version: 0,
    submitted: false,
    confirmed: [],
  })
  await page.goto('/')
  await expect(page.locator('#source [data-group-number]')).toHaveCount(0)
  await page.getByRole('link', { name: '命题裁定' }).click()
  if (id === 'review-02') await button(page, '下一篇').click()
  await expect(page.locator('h1')).toHaveText(initial.title)
  await expect(button(page, '确认范围')).toHaveCount(0)
  return { initial, read, path }
}

const choice = (page: Page, id: string, index: number) =>
  dispute(page, id).locator('.choice').nth(index)
test('整卡点击取舍，悬停预览，已保留条目只强调原命题框', async ({ page }) => {
  const { initial } = await openReview(page, 'review-01')
  expect(initial.submissions).toHaveLength(3)
  const first = dispute(page, 'G1')
  const second = dispute(page, 'G2')
  const third = dispute(page, 'G3')
  const cards = first.locator('.choice')
  const preview = page.locator('#source [data-preview]')
  await expect(cards).toHaveCount(4)
  const left = '本案中，原、被告之间系劳务合同关系，'
  const right = '原告已依约提供劳务，'
  await expect(cards.locator('.tag')).toHaveText([
    'SM 个别规范判断',
    'SF 个别事实判断',
    'SM 个别规范判断',
    'SF 个别事实判断',
  ])
  await expect(cards).toContainText([left, left, left + right, right])
  await expect(cards.locator('.sources')).toHaveText([
    '1/3 人标注者甲',
    '1/3 人标注者丙',
    '1/3 人标注者乙',
    '2/3 人标注者甲、标注者丙',
  ])
  await expect(second.locator('.sources')).toHaveText([
    '2/3 人标注者甲、标注者丙',
    '1/3 人标注者乙',
  ])
  await expect(third.locator('.sources')).toHaveText('2/3 人标注者甲、标注者丙')
  await expect(page.getByText('本组未标注')).toHaveCount(0)
  await expect(page.getByRole('checkbox', { name: '仅未处理' })).toHaveCount(0)
  await expect(page.getByText(/各份提交的裁判理由范围不同/)).toBeVisible()
  await expect(button(page, '拆分')).toBeDisabled()
  await expect(button(page, '调整裁判理由范围')).toBeEnabled()
  await screenshot(page, process.env.ADJUDICATION_NOTICE_SCREENSHOT)
  await button(page, '好的').click()
  await expect(button(page, '好的')).toHaveCount(0)
  await expect(button(page, '撤销')).toBeDisabled()
  await page.reload()
  await expect(cards).toHaveCount(4)
  await expect(button(page, '好的')).toHaveCount(0)
  for (const group of [first, second, third]) {
    await expect(group.getByRole('checkbox')).toHaveCount(0)
    await expect(group.getByRole('button', { name: /对照|并排/ })).toHaveCount(0)
    const bounds = await group.locator('.choice').evaluateAll((nodes) =>
      nodes.map((node) => {
        const style = getComputedStyle(node)
        const { top, bottom, left } = node.getBoundingClientRect()
        const framed = style.borderWidth.split(' ').every((width) => parseFloat(width) > 0)
        return { top, bottom, left, rounded: parseFloat(style.borderRadius) > 0, framed }
      }),
    )
    expect(bounds.every((box) => box.rounded && box.framed)).toBe(true)
    for (const [index, box] of bounds.slice(1).entries()) {
      expect(box.top).toBeGreaterThanOrEqual(bounds[index].bottom)
      expect(box.left).toBe(bounds[index].left)
    }
  }
  for (const card of await cards.all()) await expect(card).toBeInViewport({ ratio: 1 })
  await cards.first().hover()
  await expect(preview).toHaveText(left)
  await expect(preview).toHaveAttribute('data-preview', 'SM')
  await screenshot(page, process.env.ADJUDICATION_SCREENSHOT)
  await cards.nth(2).hover()
  await expect(preview).toHaveText(left + right)
  await page.locator('h1').hover()
  await expect(preview).toHaveCount(0)
  const card = cards.nth(1)
  const marks = page.locator('#source [data-id]')
  const retained = marks.filter({ hasText: left })
  await expect(first.getByRole('button', { name: /^(保留|移除)$/ })).toHaveCount(0)
  await card.locator('.sources').click()
  await expect(card).toHaveAttribute('aria-pressed', 'true')
  await expect(card.locator('svg')).toBeVisible()
  await expect(card).toBeFocused()
  await expect(preview).toHaveCount(0)
  await expect(page.locator('#source .focused, #source .emphasized')).toHaveCount(0)
  await card.hover({ position: { x: 24, y: 12 } })
  await expect(page.locator('.preview-label')).toHaveCount(0)
  await expect(marks).toHaveCount(initial.items.length + 1)
  await expect(retained).toHaveText(left)
  await expect(retained).toHaveAttribute('data-number', /^P/)
  await expect(first.getByRole('button', { name: '确认本组' })).toBeEnabled()
  await screenshot(page, process.env.ADJUDICATION_SELECTED_SCREENSHOT)
  await page.locator('h1').hover()
  await card.hover()
  await expect(retained).toHaveClass(/emphasized/)
  await expect(preview).toHaveCount(0)
  await screenshot(page, process.env.ADJUDICATION_RETAINED_SCREENSHOT)
  await card.press('Space')
  await expect(card).toHaveAttribute('aria-pressed', 'false')
  await expect(marks).toHaveCount(initial.items.length)
  await expect(preview).toHaveCount(0)
  await card.press('Enter')
  await expect(card).toHaveAttribute('aria-pressed', 'true')
  await expect(retained).toHaveCount(1)
  await expect(preview).toHaveCount(0)
  await card.click()
  await expect(first.getByRole('button', { name: '确认本组' })).toBeDisabled()
})

test('按来源预览和批量取舍，组号始终对应原文起点，确认后只可预览', async ({ page }) => {
  const { initial } = await openReview(page, 'review-01')
  const first = dispute(page, 'G1')
  const second = dispute(page, 'G2')
  const third = dispute(page, 'G3')
  const source = (name: string) => first.getByRole('button', { name: '标注者' + name, exact: true })
  const preview = page.locator('#source [data-preview]')
  const marks = page.locator('#source [data-id]')
  const split = ['本案中，原、被告之间系劳务合同关系，', '原告已依约提供劳务，']
  await expect(first.locator('.source-controls button')).toHaveText([
    '标注者甲',
    '标注者乙',
    '标注者丙',
  ])
  await expect(third.locator('.source-controls button')).toHaveText(['标注者甲', '标注者丙'])
  await button(page, '好的').click()
  await expectGroupNumbers(page, initial)
  await source('甲').hover()
  await expect(first.locator('.highlighted')).toContainText(split)
  await expect(second.locator('.highlighted')).toHaveCount(0)
  await expect(preview).toHaveText(split)
  await expectGroupNumbers(page, initial)
  await expect(button(page, '撤销')).toBeDisabled()
  await screenshot(page, process.env.ADJUDICATION_BATCH_SCREENSHOT)
  const tip = page.getByRole('tooltip')
  await expect(tip).toContainText('补齐')
  const box = (await tip.boundingBox())!
  expect(box.y + box.height).toBeLessThan((await source('甲').boundingBox())!.y)
  await source('甲').click()
  await expect(preview).toHaveCount(0)
  await expect(first.locator('.highlighted')).toHaveCount(0)
  await source('甲').hover({ position: { x: 15, y: 14 } })
  await expect(page.locator('.preview-label')).toHaveCount(0)
  await page.locator('h1').hover()
  await source('甲').hover()
  await expect(page.locator('#source .emphasized')).toHaveText(split)
  await expect(preview).toHaveCount(0)
  await expect(source('甲')).toHaveAttribute('aria-pressed', 'true')
  await expect(source('丙')).toHaveAttribute('aria-pressed', 'mixed')
  await expect(source('丙')).toBeDisabled()
  await expect(source('乙')).toHaveAccessibleDescription(/冲突/)
  await expect(first.getByRole('button', { name: '确认本组' })).toBeEnabled()
  await expect(marks).toHaveCount(initial.items.length + 2)
  await source('乙').hover()
  await expect(first.locator('.highlighted')).toHaveCount(1)
  await expect(first.locator('.highlighted')).toContainText(split.join(''))
  await expect(page.getByRole('tooltip')).toContainText(/冲突/)
  await expect(preview).toHaveAttribute('data-preview', 'SM')
  await expect(preview).toHaveText(split.join(''))
  await expect(marks).toHaveCount(initial.items.length)
  await page.locator('h1').hover()
  await expect(marks).toHaveCount(initial.items.length + 2)
  await button(page, '撤销').click()
  await expect(marks).toHaveCount(initial.items.length)
  await expect(first.locator('.highlighted')).toHaveCount(0)
  await button(page, '重做').click()
  await expect(marks).toHaveCount(initial.items.length + 2)
  await expectGroupNumbers(page, initial)
  await choice(page, 'G1', 0).click()
  await expect(source('丙')).toBeEnabled()
  await expect(source('甲')).toHaveAttribute('aria-pressed', 'mixed')
  await source('丙').click()
  await expect(choice(page, 'G1', 1)).toHaveClass(/kept/)
  await expect(choice(page, 'G1', 3)).toHaveClass(/kept/)
  await source('丙').click()
  await expect(marks).toHaveCount(initial.items.length)
  await button(page, '撤销').click()
  const layout = () =>
    first.evaluate((card) => {
      const header = card.querySelector('header button')!.getBoundingClientRect()
      const source = card.querySelector('.source-controls button')!
      const choice = card.querySelector('.choice')!
      const style = (node: Element) => {
        const { backgroundColor, color, opacity } = getComputedStyle(node)
        return { backgroundColor, color, opacity }
      }
      return {
        headerWidth: header.width,
        headerHeight: header.height,
        sourceOffset: source.getBoundingClientRect().top - header.top,
        choiceOffset: choice.getBoundingClientRect().top - header.top,
        source: style(source),
        choice: style(choice),
        excerpt: style(choice.querySelector('.excerpt')!).color,
        tag: getComputedStyle(choice.querySelector('.tag')!).filter,
      }
    })
  const before = await layout()
  expect(before.headerHeight).toBeGreaterThanOrEqual(44)
  expect(Math.round(before.headerWidth)).toBe(await first.evaluate((card) => card.clientWidth))
  expect(before.source).toEqual(before.choice)
  expect(before.source.opacity).toBe('1')
  expect(before.excerpt).toBe(before.source.color)
  expect(before.tag).toBe('grayscale(1)')
  await first.getByRole('button', { name: '确认本组' }).click()
  await expectGroupNumbers(page, initial, ['G1'])
  await first.getByRole('button', { name: /已保留 2 条/ }).click()
  expect(await layout()).toEqual(before)
  await expect(source('甲')).toBeDisabled()
  await expect(source('丙')).toBeDisabled()
  await source('甲').hover()
  await expect(preview).toHaveText(split[0])
  await expect(page.locator('#source .emphasized')).toHaveText(split[1])
  await expect(first.locator('.highlighted')).toContainText(split)
  await expect(marks).toHaveCount(initial.items.length + 1)
  await expect(choice(page, 'G1', 1)).toBeDisabled()
  await choice(page, 'G1', 1).press('Enter')
  await expect(choice(page, 'G1', 1)).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByText('已确认 1 / 3')).toBeVisible()
})

test('仅待处理组保留原文定位入口，确认后点击命题查看结果，改判恢复原组号', async ({ page }) => {
  const { initial } = await openReview(page, 'review-01')
  const groups = button(page, '分歧比对')
  const results = button(page, '裁定结果')
  const first = dispute(page, 'G1')
  const third = dispute(page, 'G3')
  const retained = page.locator('#source [data-id]').filter({ hasText: '系劳务合同关系' })
  await button(page, '原始提交').click()
  await button(page, '查看第 3 组').press('Enter')
  await expect(groups).toHaveAttribute('aria-pressed', 'true')
  await expect(third.locator('header')).toBeInViewport({ ratio: 1 })
  await expect(third.locator('.choice')).toBeFocused()
  await expect(button(page, '撤销')).toBeDisabled()

  await choice(page, 'G1', 0).click()
  await results.click()
  await retained.click()
  await expect(groups).toHaveAttribute('aria-pressed', 'true')
  await first.getByRole('button', { name: '确认本组' }).click()
  await expectGroupNumbers(page, initial, ['G1'])
  await expect(page.locator('#source [data-group="G1"]')).toHaveCount(0)
  await retained.click()
  await expect(results).toHaveAttribute('aria-pressed', 'true')
  await expect(retained).toHaveClass(/selected/)
  await expect(page.locator('[data-edge]')).toHaveCount(0)
  await groups.click()
  await expect(first.locator('.summary')).toHaveAttribute('aria-expanded', 'false')
  await third.getByRole('button', { name: '全部舍弃' }).click()
  await dispute(page, 'G2').getByRole('button', { name: '全部舍弃' }).click()
  await results.click()
  await retained.click()
  await expect(results).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('[data-edge]')).toHaveCount(2)

  await expect(page.locator('#source [data-group], #source [data-group-number]')).toHaveCount(0)
  await groups.click()
  await page.setViewportSize({ width: 390, height: 844 })
  await first.locator('.summary').click()
  await first.getByRole('button', { name: '改判' }).click()
  await expectGroupNumbers(page, initial, ['G2', 'G3'])
  await button(page, '查看第 1 组').click()
  await expect(first.locator('header')).toBeInViewport({ ratio: 1 })
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await button(page, '撤销').click()
  await expect(page.getByText('已确认 3 / 3')).toBeVisible()
  await button(page, '撤销').click()
  await expectGroupNumbers(page, initial, ['G1', 'G3'])
  await expect(dispute(page, 'G2')).toContainText('待处理')
  await expect(page.getByText('已确认 2 / 3')).toBeVisible()
})

test('点击分歧标题定位整组原文，重复定位和切换组只保留最近一次高亮', async ({ page }) => {
  await page.clock.install()
  await openReview(page, 'review-01')
  const first = dispute(page, 'G1')
  const title = first.getByRole('button', { name: /第 1 组/ })
  const third = dispute(page, 'G3')
  const other = third.getByRole('button', { name: /第 3 组/ })
  const focused = page.locator('#source .group-focus')
  const frames = page.locator('.frame.group-focus')
  const target = page.locator('#source [data-group="G1"]')
  const normal = await target.evaluate((node) => getComputedStyle(node).backgroundColor)
  const split = ['本案中，原、被告之间系劳务合同关系，', '原告已依约提供劳务，']
  const last = '原告主张另有劳务报酬 600 元，'
  await choice(page, 'G1', 0).hover()
  await title.click()
  await expect(page.locator('#source [data-preview]')).toHaveCount(0)
  await expect(focused).toHaveText(split.join(''))
  await expect(button(page, '撤销')).toBeDisabled()
  await page.clock.fastForward(1500)
  await expect(focused).toHaveCount(0)

  await choice(page, 'G1', 3).click()
  const kept = target.locator('[data-id]')
  const color = await kept.evaluate((node) => getComputedStyle(node).backgroundColor)
  await expect(kept).toHaveText(split[1])
  await expect(target.locator('[data-group-number]')).toHaveCount(1)
  await expect(target).toHaveCSS('display', 'inline')
  await expect(target).toHaveCSS('box-decoration-break', 'slice')
  const transparent = 'rgba(0, 0, 0, 0)'
  await expect(target).toHaveCSS('border-top-color', transparent)
  await expect(target).toHaveCSS('box-shadow', 'none')
  await kept.hover()
  await expect(target).not.toHaveCSS('border-top-color', transparent)
  await expect(kept).toHaveCSS('background-color', color)
  await page.locator('h1').hover()
  await expect(target).toHaveCSS('border-top-color', transparent)
  await expect(target).toHaveCSS('background-color', normal)
  await page.setViewportSize({ width: 390, height: 844 })
  await other.click()
  await expect(focused).toHaveText(last)
  await expect(focused).toBeInViewport({ ratio: 1 })
  await title.press('Enter')
  await expect(title).toBeFocused()
  await expect(focused).toHaveText(split.join(''))
  await expect(focused).toBeInViewport({ ratio: 1 })
  await expect(focused).not.toHaveCSS('border-top-color', transparent)
  await expect(kept).toHaveCSS('background-color', color)
  const bright = await focused.evaluate((node) => getComputedStyle(node).backgroundColor)
  expect(bright).not.toBe(normal)
  const rects = () =>
    target.evaluate((node) => [...node.getClientRects()].map((r) => [r.x, r.y, r.width, r.height]))
  const lines = await rects()
  expect(lines.length).toBeGreaterThan(1)
  await page.clock.fastForward(800)
  await expect(focused).toHaveCSS('background-color', bright)
  await title.click()
  await page.clock.fastForward(600)
  await expect(focused).toHaveText(split.join(''))
  await page.clock.fastForward(430)
  await expect(focused).toHaveClass(/fading/)
  const midway = await focused.evaluate((node) => {
    for (const animation of node.getAnimations()) {
      animation.pause()
      animation.currentTime = 200
    }
    return getComputedStyle(node).backgroundColor
  })
  expect([bright, normal]).not.toContain(midway)
  await title.click()
  await expect(focused).toHaveCSS('background-color', bright)
  await page.clock.fastForward(1500)
  await expect(focused).toHaveCount(0)
  await expect(target).toHaveCSS('background-color', normal)
  await expect(target).toHaveCSS('border-top-color', transparent)
  expect(await rects()).toEqual(lines)
  await first.getByRole('button', { name: '确认本组' }).click()
  await title.click()
  await expect(title).toHaveAttribute('aria-expanded', 'true')
  await expect(frames.first()).toBeInViewport()
  const rows = await frames.evaluateAll((nodes) =>
    nodes.map((node) => node.getBoundingClientRect().toJSON()),
  )
  expect(rows.length).toBeGreaterThan(1)
  for (const [i, row] of rows.slice(1).entries()) expect(row.top).toBeGreaterThan(rows[i].bottom)
  await expect(frames.first()).toHaveCSS('border-right-width', '0px')
  await expect(frames.last()).toHaveCSS('border-left-width', '0px')
  await expect(target).toHaveCount(0)
  await expect(page.locator('#source [data-id]').filter({ hasText: split[1] })).toHaveCSS(
    'background-color',
    color,
  )
  await title.click()
  await expect(title).toHaveAttribute('aria-expanded', 'false')
  await expect(frames.first()).toBeInViewport()
  await third.getByRole('button', { name: '全部舍弃' }).click()
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await other.click()
  await expect(frames.first()).toBeInViewport()
  await page.clock.fastForward(1050)
  await expect(frames).toHaveCount(0)
  await expect(page.getByText('已确认 2 / 3')).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
})

test('所有提交一致时无核对提醒，直接允许编辑完整结果', async ({ page }) => {
  await page.route('**/api/adjudications/review-01', async (route) => {
    const response = await route.fetch()
    const copy: ReviewCopy = await response.json()
    for (const submission of copy.submissions) {
      submission.range = copy.range
      submission.items = copy.items
    }
    copy.groups = []
    await route.fulfill({ response, json: copy })
  })
  await openReview(page, 'review-01')
  await expect(button(page, '好的')).toHaveCount(0)
  await expect(button(page, '拆分')).toBeEnabled()
  await draw(page, unmarked)
  await expect(button(page, 'SF 个别事实判断')).toBeEnabled()
})

test('处理分歧时可定位结果，不能用划选、手柄、标签或删除快捷键更改命题', async ({ page }) => {
  const { initial } = await openReview(page, 'review-01')
  const source = page.locator('#source')
  const marks = source.locator('[data-id]')
  const results = page.locator('article[data-id]')
  await expect(button(page, '调整裁判理由范围')).toBeEnabled()
  await draw(page, unmarked)
  await expect(button(page, '分歧比对')).toHaveAttribute('aria-pressed', 'true')
  await button(page, '裁定结果').click()
  await expect(page.getByText(/只读.*还有 3 组分歧/)).toBeVisible()
  await expect(page.getByText('待重标')).toHaveCount(0)
  await expect(results).toHaveCount(initial.items.length)
  await results.first().locator('.entry').click()
  await expect(source.locator('.selected')).toHaveText(initial.items[0].text)
  await expect(page.locator('[data-edge]')).toHaveCount(0)
  await expect(button(page, '删除')).toBeDisabled()
  await expect(results.getByRole('button', { name: /删除/ })).toHaveCount(0)
  await expect(button(page, '清除标签')).toHaveCount(0)
  await expect(button(page, 'SF 个别事实判断')).toHaveCount(0)
  await page.keyboard.press('Delete')
  await expect(marks).toHaveCount(initial.items.length)
  await expect(button(page, '撤销')).toBeDisabled()
  await expect(page.locator('.commands .status')).toHaveText('已保存')
  await screenshot(page, process.env.ADJUDICATION_READONLY_SCREENSHOT)
  await draw(page, unmarked)
  await expect(marks).toHaveCount(initial.items.length)
})

test('逐条取舍只限制冲突项，禁用时仍可预览，移除和撤销恢复可选状态', async ({ page }) => {
  const { initial } = await openReview(page, 'review-01')
  const marks = page.locator('#source [data-id]')
  const blocked = choice(page, 'G1', 2)
  await choice(page, 'G1', 3).click()
  await expect(choice(page, 'G1', 0)).toBeEnabled()
  await expect(choice(page, 'G1', 1)).toBeEnabled()
  await expect(blocked).toBeDisabled()
  await expect(blocked).toHaveAccessibleDescription(/冲突/)
  await blocked.hover()
  await expect(page.getByRole('tooltip')).toContainText(/冲突/)
  await expect(page.locator('#source [data-preview]')).toHaveAttribute('data-preview', 'SM')
  await expect(marks).toHaveCount(initial.items.length)
  await expect(page.locator('#source [data-preview]')).toHaveText(
    '本案中，原、被告之间系劳务合同关系，原告已依约提供劳务，',
  )
  await screenshot(page, process.env.ADJUDICATION_CONFLICT_SCREENSHOT)
  await blocked.press('Enter')
  await expect(blocked).toHaveAttribute('aria-pressed', 'false')
  await page.locator('h1').hover()
  await expect(marks).toHaveCount(initial.items.length + 1)
  await expect(page.locator('#source [data-preview]')).toHaveCount(0)
  await choice(page, 'G1', 0).click()
  await expect(choice(page, 'G1', 1)).toBeDisabled()
  await expect(marks).toHaveCount(initial.items.length + 2)
  const remove = choice(page, 'G1', 0)
  await remove.click()
  await expect(marks).toHaveCount(initial.items.length + 1)
  await expect(choice(page, 'G1', 1)).toBeEnabled()
  await expect(blocked).toBeDisabled()
  await button(page, '撤销').click()
  await expect(remove).toHaveAttribute('aria-pressed', 'true')
  await expect(choice(page, 'G1', 1)).toBeDisabled()
  await button(page, '重做').click()
  await expect(choice(page, 'G1', 1)).toBeEnabled()
  await choice(page, 'G1', 3).click()
  await expect(blocked).toBeEnabled()
})

test('未选条目不限制缩短范围，越界条目禁用且仍可查看，范围内条目可保留', async ({ page }) => {
  const { initial } = await openReview(page, 'review-01')
  const first = dispute(page, 'G1')
  const within = choice(page, 'G1', 3)
  const outside = choice(page, 'G1', 0)
  await discardAll(page, initial)
  await button(page, '裁定结果').click()
  for (const item of initial.items.slice(0, 3))
    await page
      .locator('article[data-id]')
      .filter({ hasText: item.text })
      .getByRole('button', { name: /删除/ })
      .click()
  await button(page, '分歧比对').click()
  await first.getByRole('button', { name: /第 1 组/ }).click()
  await first.getByRole('button', { name: '改判' }).click()
  await expect(button(page, '拆分')).toBeDisabled()
  await button(page, '调整裁判理由范围').click()
  await resize(page, 'start', '原告已依约提供劳务，')
  await button(page, '应用范围').click()
  await expect(page.locator('#source')).toHaveText(/^原告已依约提供劳务，/)
  await expect(page.locator('#source [data-group-number]')).toHaveCount(0)
  await expect(outside).toBeDisabled()
  await expect(outside).toHaveAccessibleDescription(/超出裁判理由范围/)
  await expect(choice(page, 'G1', 2)).toBeDisabled()
  await expect(within).toBeEnabled()
  await first.getByRole('button', { name: /第 1 组/ }).click()
  await expect(page.getByRole('checkbox', { name: '显示全文' })).toBeChecked()
  await expect(page.locator('#source .group-focus')).toHaveText(
    '本案中，原、被告之间系劳务合同关系，原告已依约提供劳务，',
  )
  const source = first.getByRole('button', { name: '标注者甲', exact: true })
  await expect(source).toBeDisabled()
  await expect(source).toHaveAccessibleDescription(/超出裁判理由范围/)
  await source.hover()
  await expect(page.locator('#source [data-group-number]').first()).toHaveAttribute(
    'data-group-number',
    '1',
  )
  await expect(page.locator('#source [data-preview]')).toHaveCount(2)
  await outside.hover()
  await expect(page.getByRole('tooltip')).toContainText(/超出裁判理由范围/)
  await expect(page.getByRole('checkbox', { name: '显示全文' })).toBeChecked()
  await expect(page.locator('#source [data-preview]').first()).toHaveText(
    '本案中，原、被告之间系劳务合同关系，',
  )
  await screenshot(page, process.env.ADJUDICATION_OUTSIDE_SCREENSHOT)
  await button(page, '撤销').click()
  await expect(outside).toBeEnabled()
  await button(page, '重做').click()
  await expect(outside).toBeDisabled()
  await within.click()
  await expect(first.getByRole('button', { name: '确认本组' })).toBeEnabled()
  await button(page, '调整裁判理由范围').click()
  await resize(page, 'start', '已依约提供劳务，')
  await expect(page.getByRole('alert')).toContainText('「原告已依约提供劳务，」')
  await button(page, '应用范围').click()
  await expect(page.locator('#source [data-id]').first()).toHaveText('原告已依约提供劳务，')
})

test('分歧比对和原始提交显示全部标签与来源，同一原文的不同标签分行核对', async ({ page }) => {
  const { initial } = await openReview(page, 'review-01')
  const review = page.getByRole('region', { name: '命题裁定' })
  const text = '被告尚欠原告劳务报酬 11000 元，'
  const labels = ['SF 个别事实判断', 'SM 个别规范判断']
  await expect(review.getByRole('combobox')).toHaveCount(0)
  await expect(review.getByText('已确认 0 / 3')).toBeVisible()
  await expect(review.locator('article[data-group]')).toContainText([
    '范围和标签不同',
    '标签不同',
    '部分提交',
  ])
  const group = dispute(page, 'G2')
  await expect(group.locator('.choice')).toContainText(labels)
  await expect(group.getByRole('button', { name: /11000 元/ })).toHaveCount(2)
  await group
    .getByRole('button', { name: /11000 元/ })
    .last()
    .hover()
  await expect(page.locator('#source [data-preview]')).toHaveText(text)
  await screenshot(page, process.env.ADJUDICATION_LABELS_SCREENSHOT)
  await button(page, '原始提交').click()
  await expect(review.getByRole('combobox')).toHaveCount(0)
  await expect(review.getByText('3 份有效提交 · 只读')).toBeVisible()
  await expect(review.getByRole('columnheader')).toContainText([
    '原始标注',
    ...initial.submissions.map(({ source }) => source),
  ])
  const rows = review.getByRole('row')
  await expect(rows.filter({ hasText: initial.items[0].text })).toHaveCount(1)
  const variants = rows.filter({ hasText: text })
  await expect(variants).toHaveCount(2)
  for (const label of labels) {
    const row = variants.filter({ hasText: label })
    for (const [index, submission] of initial.submissions.entries()) {
      const marked = submission.items.some(
        (item) => item.text === text && item.labels.at(-1) === label.split(' ')[0],
      )
      const cell = row.getByRole('cell').nth(index + 1)
      await expect(cell.getByLabel('已标注')).toHaveCount(marked ? 1 : 0)
    }
    await row.getByRole('button').click()
    await expect(page.locator('#source .focused')).toHaveText(text)
  }
  await screenshot(page, process.env.ADJUDICATION_SOURCES_SCREENSHOT)
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(review.getByText('3 份有效提交 · 只读')).toBeInViewport({ ratio: 1 })
  await button(page, '分歧比对').click()
  await expect(review.getByText('已确认 0 / 3')).toBeInViewport({ ratio: 1 })
  await expect(review.locator('article[data-group]')).toHaveCount(initial.groups.length)
  await expect(review.locator('.choice').first()).toBeInViewport()
  await page.locator('#source [data-group-number]').first().scrollIntoViewIfNeeded()
  expect(
    await review
      .locator('.choice')
      .evaluateAll((cards) => cards.every((card) => card.scrollWidth <= card.clientWidth)),
  ).toBe(true)
  await screenshot(page, process.env.ADJUDICATION_MOBILE_SCREENSHOT)
})

test('改判前指出跨组冲突，继续后仅受影响的组需要重新确认', async ({ page }) => {
  const { initial } = await openReview(page, 'review-01')
  await discardAll(page, initial)
  await button(page, '裁定结果').click()
  const middle = '被告应向原告支付该 11000 元。'
  await page
    .locator('article[data-id]')
    .filter({ hasText: middle })
    .getByRole('button', { name: /删除/ })
    .click()
  const spanning = '11000 元，' + middle + '原告主张另有劳务报酬'
  await draw(page, spanning)
  const mark = page.locator('#source [data-id]').filter({ hasText: spanning })
  await expect(mark).toHaveCount(1)
  await expect(page.locator('#source [data-group], #source [data-group-number]')).toHaveCount(0)
  await button(page, '分歧比对').click()
  const second = dispute(page, 'G2')
  await second.locator('.summary').click()
  await expect(second.locator('.summary')).toHaveAttribute('aria-expanded', 'true')
  await second.getByRole('button', { name: '改判' }).click()
  const dialog = page.getByRole('dialog', { name: '确认改判' })
  await expect(dialog).toContainText(spanning)
  await expect(dialog).toContainText('第 3 组也需要重新确认')
  await dialog.getByRole('button', { name: '继续改判' }).click()
  await expect(page.getByText('已确认 1 / 3')).toBeVisible()
  await expect(dispute(page, 'G1')).toContainText('已舍弃')
  for (const id of ['G2', 'G3']) await expect(dispute(page, id)).toContainText('请选择条目')
  await button(page, '撤销').click()
  await expect(page.getByText('已确认 3 / 3')).toBeVisible()
  await expect(page.locator('#source [data-id]').filter({ hasText: spanning })).toHaveCount(1)
  await button(page, '拆分').click()
  const { x1, y1 } = await locateText(page, '原告主张另有劳务报酬')
  await page.mouse.click(x1, y1)
  await expect(page.locator('#source [data-id]').filter({ hasText: middle })).toHaveText(
    '11000 元，' + middle,
  )
  await page.keyboard.press('Escape')
  await expect(page.locator('#source [data-group], #source [data-group-number]')).toHaveCount(0)
})

test('确认后按原序折叠，刷新后可展开改判，补划定稿后只能查看', async ({ page }) => {
  const { initial, read, path } = await openReview(page, 'review-01')
  const group = (id: string) => dispute(page, id)
  const comparison = button(page, '分歧比对')
  const summary = (id: string) => group(id).getByRole('button', { name: /第\s*\d+\s*组/ })
  const collapsed = async (id: string, text: string) => {
    await expect(summary(id)).toContainText(text)
    await expect(summary(id)).toHaveAttribute('aria-expanded', 'false')
    await expect(group(id).locator('.choice').first()).toBeHidden()
  }
  const expand = async (id: string) => {
    await summary(id).click()
    await expect(summary(id)).toHaveAttribute('aria-expanded', 'true')
    await expect(group(id).getByRole('group', { name: '本组来源' })).toBeVisible()
    await expect(group(id).getByText('当前裁定')).toBeVisible()
    await expect(group(id).locator('.choice').first()).toBeVisible()
  }
  const results = button(page, '裁定结果')
  const split = button(page, '拆分')
  const choose = (id: string, name: string) =>
    group(id).getByRole('button', { name, exact: true }).click()
  const marks = page.locator('#source [data-id]')
  await expect(marks).toHaveCount(initial.items.length)
  await expect(button(page, '好的')).toBeVisible()
  await page.locator('#source [data-group="G3"]').click()
  await expect(group('G3').getByRole('button', { name: /600 元/ })).toBeFocused()
  await group('G1')
    .getByRole('button', { name: /SF 个别事实判断\s*原告已依约提供劳务/ })
    .hover()
  await expect(page.locator('#source [data-preview]')).toHaveText('原告已依约提供劳务，')
  await button(page, '定稿').click()
  await expect(page.getByRole('alert')).toContainText('分歧')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  const secondSource = group('G1').getByRole('button', { name: '标注者乙', exact: true })
  await secondSource.click()
  await choose('G1', '确认本组')
  await collapsed('G1', '已保留 1 条')
  await expect(page.getByText('已确认 1 / 3')).toBeVisible()
  await expect(page.locator('article[data-group]')).toContainText(['第 1 组', '第 2 组', '第 3 组'])
  await button(page, '撤销').click()
  await expect(group('G1').getByRole('button', { name: '确认本组' })).toBeEnabled()
  await button(page, '重做').click()
  await collapsed('G1', '已保留 1 条')
  await results.click()
  await expect(
    page
      .locator('article[data-id]')
      .filter({ hasText: '本案中，原、被告之间系劳务合同关系，原告已依约提供劳务，' }),
  ).toBeVisible()
  const saved = page.waitForResponse((r) => r.url().endsWith(path + '/draft'))
  await page.keyboard.press('Control+s')
  expect((await saved).ok()).toBe(true)
  await page.reload()
  await collapsed('G1', '已保留 1 条')
  await expect(split).toBeDisabled()
  await expand('G1')
  await expect(secondSource).toHaveAttribute('aria-pressed', 'true')
  await expect(secondSource).toBeDisabled()
  await expect(group('G1').locator('.choice')).toHaveCount(4)
  await summary('G1').click()
  await collapsed('G1', '已保留 1 条')
  await expand('G1')
  await choose('G1', '改判')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(choice(page, 'G1', 0)).toBeDisabled()
  await choice(page, 'G1', 2).click()
  await choice(page, 'G1', 0).click()
  await choice(page, 'G1', 3).click()
  await expect(marks).toContainText([
    '本案中，原、被告之间系劳务合同关系，',
    '原告已依约提供劳务，',
  ])
  await choice(page, 'G1', 0).click()
  await choose('G1', '确认本组')
  await collapsed('G1', '已保留 1 条')
  const conflict = choice(page, 'G2', 0)
  await choice(page, 'G2', 1).click()
  await expect(conflict).toBeDisabled()
  await expect(conflict).toHaveAccessibleDescription(/冲突/)
  await choice(page, 'G2', 1).click()
  await choice(page, 'G2', 0).click()
  await choose('G2', '确认本组')
  await expect(group('G3').getByRole('button', { name: '确认本组' })).toBeDisabled()
  await choose('G3', '全部舍弃')
  await expect(comparison).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByText('已确认 3 / 3')).toBeVisible()
  await collapsed('G3', '已舍弃')
  await expect(split).toBeEnabled()
  await page.keyboard.press('Control+z')
  await expect(split).toBeDisabled()
  await page.keyboard.press('Control+y')
  await expect(split).toBeEnabled()
  const discarded = page.waitForResponse((r) => r.url().endsWith(path + '/draft'))
  await button(page, '保存').click()
  expect((await discarded).ok()).toBe(true)
  await page.reload()
  await expect(comparison).toHaveAttribute('aria-pressed', 'true')
  await expect(split).toBeEnabled()
  await collapsed('G1', '已保留 1 条')
  await collapsed('G2', '已保留 1 条')
  await collapsed('G3', '已舍弃')
  await screenshot(page, process.env.ADJUDICATION_COLLAPSED_SCREENSHOT)
  await expand('G3')
  await expect(split).toBeEnabled()
  await expect(choice(page, 'G3', 0)).toBeDisabled()
  await screenshot(page, process.env.ADJUDICATION_EXPANDED_SCREENSHOT)
  await choose('G3', '改判')
  await expect(split).toBeDisabled()
  await choice(page, 'G3', 0).click()
  await choose('G3', '确认本组')
  await collapsed('G3', '已保留 1 条')
  await expect(marks).toContainText(['原告主张另有劳务报酬 600 元，'])
  await expand('G3')
  await choose('G3', '改判')
  await choose('G3', '全部舍弃')
  await collapsed('G3', '已舍弃')
  await results.click()
  await expect(page.getByText('已确认的决定')).toHaveCount(0)
  await expect(button(page, '改判')).toHaveCount(0)
  await expect(page.locator('article[data-id]')).toHaveCount(initial.items.length + 2)
  await screenshot(page, process.env.ADJUDICATION_RESULTS_SCREENSHOT)
  await draw(page, unmarked)
  await button(page, 'SF 个别事实判断').click()
  const added = page.locator('article[data-id]').filter({ hasText: unmarked })
  await expect(added).toContainText('裁定增改')
  const debt = '被告尚欠原告劳务报酬 11000 元，'
  const relabeled = page.locator('article[data-id]').filter({ hasText: debt })
  await relabeled.locator('.entry').click()
  await page.keyboard.press('Delete')
  await expect(relabeled).toHaveCount(0)
  await expect(split).toBeEnabled()
  await draw(page, debt)
  await button(page, 'IS 争议焦点').click()
  await expect(relabeled).toContainText('IS 争议焦点')
  await comparison.click()
  await collapsed('G2', '已保留 1 条')
  await expand('G2')
  await expect(split).toBeEnabled()
  const prompt = page.getByRole('dialog', { name: '确认改判' })
  const retain = choice(page, 'G2', 1)
  await choose('G2', '改判')
  await expect(prompt).toContainText('当前冲突的自定义内容会被撤销')
  await expect(prompt).toContainText(debt)
  await expect(prompt).not.toContainText(unmarked)
  await page.keyboard.press('Control+z')
  await prompt.getByRole('button', { name: '取消' }).click()
  await expect(summary('G2')).toHaveAttribute('aria-expanded', 'true')
  await expect(group('G2')).toContainText('IS 争议焦点')
  await expect(split).toBeEnabled()
  await choose('G2', '改判')
  await page.keyboard.press('Escape')
  await expect(prompt).toHaveCount(0)
  await choose('G2', '改判')
  await prompt.getByRole('button', { name: '继续改判' }).click()
  await expect(split).toBeDisabled()
  await expect(retain).toBeEnabled()
  await expect(group('G2')).toContainText('请选择条目')
  await expect(group('G2').getByRole('button', { name: '确认本组' })).toBeDisabled()
  await button(page, '撤销').click()
  await collapsed('G2', '已保留 1 条')
  await expect(split).toBeEnabled()
  await button(page, '重做').click()
  await expect(retain).toBeEnabled()
  const pending = page.waitForResponse((r) => r.url().endsWith(path + '/draft'))
  await button(page, '保存').click()
  expect((await pending).ok()).toBe(true)
  await page.reload()
  await expect(split).toBeDisabled()
  await expect(retain).toBeEnabled()
  await screenshot(page, process.env.ADJUDICATION_REOPENED_SCREENSHOT)
  await results.click()
  await expect(added).toContainText('裁定增改')
  await expect(relabeled).toHaveCount(0)
  await comparison.click()
  await retain.click()
  await choose('G2', '确认本组')
  await expect(split).toBeEnabled()
  await expect(comparison).toHaveAttribute('aria-pressed', 'true')
  await results.click()
  await relabeled.locator('.entry').click()
  await button(page, 'SF 个别事实判断').click()
  await expect(relabeled).toContainText('SF 个别事实判断')
  await expect(button(page, '删除')).toBeEnabled()
  await expect(page.locator('[data-edge]')).toHaveCount(2)
  await screenshot(page, process.env.ADJUDICATION_EDITABLE_SCREENSHOT)
  await button(page, '定稿').click()
  await expect(page.getByRole('dialog')).toContainText('只读')
  await button(page, '确认定稿').click()
  await expect(page.locator('.commands .status')).toContainText('已定稿')
  await page.reload()
  await expect(page.locator('.commands .status')).toContainText('已定稿')
  await expect(button(page, '拆分')).toBeDisabled()
  await expect(button(page, '重新比对')).toHaveCount(0)
  await expect(button(page, '撤回提交')).toHaveCount(0)
  await expect(button(page, '好的')).toHaveCount(0)
  await expect(page.locator('#source [data-group], #source [data-group-number]')).toHaveCount(0)
  await comparison.click()
  await expand('G2')
  await collapsed('G3', '已舍弃')
  await expand('G3')
  await expect(page.locator('.frame.group-focus').first()).toBeInViewport()
  await expect(button(page, '改判')).toHaveCount(0)
  await expect(group('G3').getByRole('button', { name: '标注者甲', exact: true })).toBeDisabled()
  const result = await read()
  expect(result.submitted).toBe(true)
  expect(result.submissions).toEqual(initial.submissions)
  expect(result.items).toContainEqual(expect.objectContaining({ text: unmarked, labels: ['SF'] }))
  expect(result.items).toContainEqual(
    expect.objectContaining({ text: '被告尚欠原告劳务报酬 11000 元，', labels: ['SF'] }),
  )
  const texts = result.items.map((item) => item.text)
  expect(texts).toContain('原告已依约提供劳务，')
  expect(texts).not.toContain('本案中，原、被告之间系劳务合同关系，')
  expect(texts).not.toContain('原告主张另有劳务报酬 600 元，')
})

test('提交范围不相接时可补划中间原文，拖动起止点、保存重载和重新比对沿用连续范围', async ({
  page,
}) => {
  const { initial, read, path } = await openReview(page, 'review-02')
  await page.setViewportSize({ width: 390, height: 844 })
  for (const name of ['切换文书', '保存', '定稿', '好的'])
    await expect(button(page, name)).toBeInViewport({ ratio: 1 })
  await page.setViewportSize({ width: 1440, height: 900 })
  const chars = Array.from(initial.text)
  const ranges = initial.submissions.map((copy) => copy.range)
  const { start, end } = initial.range
  expect(start).toBe(Math.min(...ranges.map((range) => range.start)))
  expect(end).toBe(Math.max(...ranges.map((range) => range.end)))
  const gap = '双方在交接单上注明房屋设施完好。'
  const offset = initial.text.indexOf(gap)
  expect(offset).toBeGreaterThan(start)
  expect(ranges.every((range) => range.end <= offset || range.start >= offset + gap.length)).toBe(
    true,
  )
  const original = chars.slice(start, end).join('')
  const source = page.locator('#source')
  await expect(source).toHaveText(original, { useInnerText: true })
  const full = page.getByRole('checkbox', { name: '显示全文' })
  const adjust = button(page, '调整裁判理由范围')
  const apply = button(page, '应用范围')
  const prefix = '本院认为，'
  await adjust.click()
  await expect(full).toBeDisabled()
  await expect(source).toHaveText(initial.text)
  await expect(page.locator('[data-edge]')).toHaveCount(2)
  await expect(page.getByRole('button', { name: /新增区间|删除区间/ })).toHaveCount(0)
  await button(page, '定位终点').click()
  await resize(page, 'end', '签收。')
  await button(page, '还原').click()
  await expect(source.locator('.inside')).toHaveText(original)
  await button(page, '定位起点').click()
  await resize(page, 'start', prefix)
  await expect(source.locator('.inside')).toHaveText(prefix + original)
  await screenshot(page, process.env.ADJUDICATION_RANGE_SCREENSHOT)
  await apply.click()
  await expect(full).not.toBeChecked()
  await expect(source).toHaveText(prefix + original)
  await button(page, '撤销').click()
  await expect(source).toHaveText(original)
  await button(page, '重做').click()
  await draw(page, gap)
  await expect(source.locator('[data-id]')).toHaveCount(0)
  await discardAll(page, initial)
  await draw(page, gap)
  await expect(source.locator('[data-id]')).toHaveText(gap)
  await button(page, 'SF 个别事实判断').click()
  await expect(source.locator('[data-id]')).toHaveText(gap)
  const saved = page.waitForResponse((r) => r.url().endsWith(path + '/draft'))
  await button(page, '保存').click()
  expect((await saved).ok()).toBe(true)
  const adjusted = { start: start - prefix.length, end }
  expect((await read()).range).toEqual(adjusted)
  await page.reload()
  await expect(source).toHaveText(prefix + original)
  await expect(source.locator('[data-id]')).toHaveText(gap)
  await adjust.click()
  await resize(page, 'end', '签收。')
  await expect(page.getByRole('alert')).toContainText('以下片段将超出范围')
  await expect(page.getByRole('alert')).toContainText(gap)
  await screenshot(page, process.env.ADJUDICATION_REJECTED_SCREENSHOT)
  await apply.click()
  await expect(source).toHaveText(prefix + original)
  await expect(source.locator('[data-id]')).toHaveText(gap)
  await button(page, '重新比对').click()
  await page.keyboard.press('Escape')
  expect((await read()).range).toEqual(adjusted)
  await button(page, '重新比对').click()
  await button(page, '确认重新比对').click()
  await expect(source).toHaveText(original)
  expect(await read()).toMatchObject({
    range: initial.range,
    items: initial.items,
    confirmed: [],
  })
})
