import { expect, test, type Page } from '@playwright/test'
import type { ReviewCopy } from '../src/core/adjudication'
import { draw } from './selection'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const dispute = (page: Page, id: string) => page.locator('article[data-group="' + id + '"]')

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
    rangeConfirmed: false,
    confirmed: [],
  })
  await page.goto('/')
  await page.getByRole('link', { name: '命题裁定' }).click()
  if (id === 'review-02') await button(page, '下一篇').click()
  await expect(page.locator('h1')).toHaveText(initial.title)
  return { initial, read, path }
}

test('完整方案按人合并、纵向排列，悬停联动原文并可临时并排对照任意两种方案', async ({ page }) => {
  const { initial } = await openReview(page, 'review-01')
  expect(initial.submissions).toHaveLength(3)
  const first = dispute(page, 'G1')
  const second = dispute(page, 'G2')
  const third = dispute(page, 'G3')
  const cards = first.locator('.proposal')
  const plans = (name: string) => first.getByRole('button', { name: '方案 ' + name, exact: true })
  const pair = (name: string) => first.getByRole('checkbox', { name: '对照方案 ' + name })
  const preview = page.locator('#source [data-preview]')
  await expect(cards).toHaveCount(3)
  await expect(first.getByRole('button', { name: '含共享条目 1' })).toHaveCount(2)
  await expect(second.locator('.proposal')).toHaveCount(2)
  await expect(second.locator('.proposal').first()).toContainText('2/3 人')
  await expect(second.locator('.proposal').first()).toContainText('标注者甲、标注者丙')
  await expect(third.locator('.proposal')).toHaveCount(2)
  await expect(third.locator('.proposal').last()).toContainText('本组未标注')
  await button(page, '确认范围').click()
  for (const group of [first, second, third]) {
    const bounds = await group
      .locator('.proposal')
      .evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect()))
    for (const [index, box] of bounds.slice(1).entries()) {
      expect(box.top).toBeGreaterThanOrEqual(bounds[index].bottom)
      expect(box.left).toBe(bounds[index].left)
    }
  }
  await plans('A').hover()
  await expect(preview).toHaveText(['本案中，原、被告之间系劳务合同关系，', '原告已依约提供劳务，'])
  await expect(preview.first()).toHaveAttribute('data-preview', 'SM')
  await expect(preview.last()).toHaveAttribute('data-preview', 'SF')
  if (process.env.ADJUDICATION_SCREENSHOT)
    await page.screenshot({ path: process.env.ADJUDICATION_SCREENSHOT })
  await plans('B').hover()
  await expect(preview).toHaveText('本案中，原、被告之间系劳务合同关系，原告已依约提供劳务，')
  await page.locator('h1').hover()
  await expect(preview).toHaveCount(0)
  await pair('A').check()
  await pair('C').check()
  await expect(cards).toHaveCount(2)
  await expect(plans('B')).toHaveCount(0)
  await plans('C').click()
  await page.locator('h1').hover()
  await expect(preview.first()).toHaveAttribute('data-preview', 'SF')
  const [left, right] = await cards.evaluateAll((nodes) =>
    nodes.map((node) => node.getBoundingClientRect()),
  )
  expect(right.left).toBeGreaterThanOrEqual(left.right)
  expect(right.top).toBe(left.top)
  if (process.env.ADJUDICATION_COMPARISON_SCREENSHOT)
    await page.screenshot({ path: process.env.ADJUDICATION_COMPARISON_SCREENSHOT })
  await button(page, '结束对照').click()
  await expect(cards).toHaveCount(3)
  await expect(pair('A')).not.toBeChecked()
  await expect(page.locator('#source [data-id]')).toHaveCount(initial.items.length)
  await expect(first.getByRole('button', { name: '确认本组' })).toBeDisabled()
})

test('核对分歧、保存改判、补划后定稿，终版只读且原始提交不变', async ({ page }) => {
  const { initial, read, path } = await openReview(page, 'review-01')
  const group = (id: string) => dispute(page, id)
  const choose = (id: string, name: string) =>
    group(id).getByRole('button', { name, exact: true }).click()
  const marks = page.locator('#source [data-id]')
  await expect(marks).toHaveCount(initial.items.length)
  await expect(button(page, '拆分')).toBeDisabled()
  await button(page, '原始提交').click()
  await expect(page.getByRole('row').filter({ hasText: initial.items[0].text })).toHaveCount(1)
  await button(page, '分歧比对').click()
  const filter = page.getByLabel('按标签筛选')
  await filter.selectOption('SM')
  await expect(group('G3')).toHaveCount(0)
  await expect(group('G1')).toBeVisible()
  await button(page, '确认范围').click()
  await page.locator('#source [data-group="G3"]').click()
  await expect(group('G3').getByRole('button', { name: /600 元/ })).toBeFocused()
  await group('G1')
    .getByRole('button', { name: /原告已依约提供劳务/ })
    .first()
    .click()
  await expect(page.locator('#source .focused')).toHaveText('原告已依约提供劳务，')
  await button(page, '定稿').click()
  await expect(page.getByRole('alert')).toContainText('分歧')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await choose('G1', '采纳标注者乙')
  await choose('G1', '确认本组')
  const saved = page.waitForResponse((r) => r.url().endsWith(path + '/draft'))
  await page.keyboard.press('Control+s')
  expect((await saved).ok()).toBe(true)
  await page.reload()
  await choose('G1', '改判')
  await choose('G1', '采纳标注者甲')
  await choose('G1', '确认本组')
  await expect(marks).toContainText([
    '本案中，原、被告之间系劳务合同关系，',
    '原告已依约提供劳务，',
  ])
  const conflict = group('G2').getByRole('button', { name: '保留', exact: true })
  await conflict.first().click()
  await conflict.click()
  await expect(page.getByRole('alert')).toContainText('冲突')
  await expect(group('G2').getByRole('button', { name: '移除' })).toHaveCount(1)
  await choose('G2', '采纳标注者甲、标注者丙')
  await choose('G2', '确认本组')
  await expect(group('G3').getByRole('button', { name: '确认本组' })).toBeDisabled()
  await choose('G3', '舍弃')
  await expect(group('G3')).toContainText('拟舍弃')
  await choose('G3', '确认本组')
  await button(page, '裁定结果').click()
  const added = '根据原告提交的欠条、微信转账记录可以认定，'
  await draw(page, added)
  await button(page, 'SF 个别事实判断').click()
  await expect(page.locator('article[data-id]').filter({ hasText: added })).toContainText(
    '裁定增改',
  )
  await button(page, '定稿').click()
  await expect(page.getByRole('dialog')).toContainText('只读')
  await button(page, '确认定稿').click()
  await expect(page.locator('.commands .status')).toContainText('已定稿')
  await page.reload()
  await expect(page.locator('.commands .status')).toContainText('已定稿')
  await expect(button(page, '拆分')).toBeDisabled()
  await expect(button(page, '重新比对')).toHaveCount(0)
  await expect(button(page, '撤回提交')).toHaveCount(0)
  const result = await read()
  expect(result.submitted).toBe(true)
  expect(result.submissions).toEqual(initial.submissions)
  expect(result.items).toContainEqual(expect.objectContaining({ text: added, labels: ['SF'] }))
  expect(result.items).toContainEqual(
    expect.objectContaining({ text: '被告尚欠原告劳务报酬 11000 元，', labels: ['SF'] }),
  )
  expect(result.items.map((item) => item.text)).not.toContain('原告主张另有劳务报酬 600 元，')
})

test('多段裁判理由隐藏间隙，删除区间可撤销，确认重新比对后恢复原始范围', async ({ page }) => {
  const { initial, read, path } = await openReview(page, 'review-02')
  await page.setViewportSize({ width: 390, height: 844 })
  for (const name of ['切换文书', '保存', '定稿', '确认范围'])
    await expect(button(page, name)).toBeInViewport({ ratio: 1 })
  await page.setViewportSize({ width: 1440, height: 900 })
  const chars = Array.from(initial.text)
  const [left, right] = initial.ranges
  const gap = chars.slice(left.end, right.start).join('').trim()
  expect(gap).not.toBe('')
  const source = page.locator('#source')
  await expect(source).not.toContainText(gap, { useInnerText: true })
  const full = page.getByRole('checkbox', { name: '显示全文' })
  await full.check()
  await expect(source).toContainText(gap, { useInnerText: true })
  await full.uncheck()
  await button(page, '调整裁判理由范围').click()
  await page.getByLabel('当前区间').selectOption('1')
  await button(page, '删除区间').click()
  await button(page, '确认范围').click()
  await button(page, '撤销').click()
  await expect(button(page, '确认范围')).toBeVisible()
  await button(page, '重做').click()
  const saved = page.waitForResponse((r) => r.url().endsWith(path + '/draft'))
  await button(page, '保存').click()
  expect((await saved).ok()).toBe(true)
  expect((await read()).ranges).toEqual([left])
  await button(page, '重新比对').click()
  await page.keyboard.press('Escape')
  expect((await read()).ranges).toEqual([left])
  await button(page, '重新比对').click()
  await button(page, '确认重新比对').click()
  await expect(button(page, '确认范围')).toBeVisible()
  expect(await read()).toMatchObject({
    ranges: initial.ranges,
    rangeConfirmed: false,
    items: initial.items,
    confirmed: [],
  })
})
