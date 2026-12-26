import { expect, test, type Page } from '@playwright/test'
import type { ReviewCopy } from '../src/core/adjudication'
import { draw, resize } from './selection'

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

test('相同方案合并来源，全部方案纵向展示，悬停和点击标题联动原文', async ({ page }) => {
  const { initial } = await openReview(page, 'review-01')
  expect(initial.submissions).toHaveLength(3)
  const first = dispute(page, 'G1')
  const second = dispute(page, 'G2')
  const third = dispute(page, 'G3')
  const cards = first.locator('.proposal')
  const plans = (name: string) => first.getByRole('button', { name: '方案 ' + name, exact: true })
  const preview = page.locator('#source [data-preview]')
  await expect(cards).toHaveCount(3)
  await expect(first.getByRole('button', { name: '含共享条目 1' })).toHaveCount(2)
  await expect(second.locator('.proposal')).toHaveCount(2)
  await expect(second.locator('.proposal').first()).toContainText('2/3 人')
  await expect(second.locator('.proposal').first()).toContainText('标注者甲、标注者丙')
  await expect(third.locator('.proposal')).toHaveCount(1)
  await expect(third.locator('.proposal')).toContainText('2/3 人')
  await expect(page.getByText('本组未标注')).toHaveCount(0)
  await expect(page.getByRole('checkbox', { name: '仅未处理' })).toHaveCount(0)
  await button(page, '确认范围').click()
  for (const group of [first, second, third]) {
    await expect(group.getByRole('checkbox')).toHaveCount(0)
    await expect(group.getByRole('button', { name: /对照|并排/ })).toHaveCount(0)
    const bounds = await group.locator('.proposal').evaluateAll((nodes) =>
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
  for (const name of ['A', 'B', 'C']) await expect(plans(name)).toBeInViewport({ ratio: 1 })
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
  await plans('C').click()
  await page.locator('h1').hover()
  await expect(preview.first()).toHaveAttribute('data-preview', 'SF')
  await expect(cards).toHaveCount(3)
  await expect(plans('B')).toBeVisible()
  await expect(page.locator('#source [data-id]')).toHaveCount(initial.items.length)
  await expect(first.getByRole('button', { name: '确认本组' })).toBeDisabled()
})

test('核对分歧、保存改判、补划后定稿，终版只读且原始提交不变', async ({ page }) => {
  const { initial, read, path } = await openReview(page, 'review-01')
  const group = (id: string) => dispute(page, id)
  const decision = (id: string) => page.locator('[data-decision="' + id + '"]')
  const reopen = (id: string) => decision(id).getByRole('button', { name: '改判' }).click()
  const results = button(page, '裁定结果')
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
  await expect(group('G1')).toHaveCount(0)
  await expect(group('G2')).toBeVisible()
  await button(page, '撤销').click()
  await expect(group('G1')).toBeVisible()
  await button(page, '重做').click()
  await expect(group('G1')).toHaveCount(0)
  await results.click()
  await expect(decision('G1')).toContainText('保留 1 条')
  await expect(
    page
      .locator('article[data-id]')
      .filter({ hasText: '本案中，原、被告之间系劳务合同关系，原告已依约提供劳务，' }),
  ).toBeVisible()
  const saved = page.waitForResponse((r) => r.url().endsWith(path + '/draft'))
  await page.keyboard.press('Control+s')
  expect((await saved).ok()).toBe(true)
  await page.reload()
  await expect(group('G2')).toBeVisible()
  await expect(group('G1')).toHaveCount(0)
  await results.click()
  await reopen('G1')
  await choose('G1', '采纳标注者甲')
  await choose('G1', '确认本组')
  await expect(marks).toContainText([
    '本案中，原、被告之间系劳务合同关系，',
    '原告已依约提供劳务，',
  ])
  const conflict = group('G2').getByRole('button', { name: '保留', exact: true })
  await conflict.last().click()
  await conflict.click()
  await expect(page.getByRole('alert')).toContainText('冲突')
  await expect(group('G2').getByRole('button', { name: '移除' })).toHaveCount(1)
  await choose('G2', '采纳标注者甲、标注者丙')
  await choose('G2', '确认本组')
  await expect(group('G3').getByRole('button', { name: '确认本组' })).toBeDisabled()
  await choose('G3', '舍弃')
  await expect(group('G3')).toContainText('拟舍弃')
  await choose('G3', '确认本组')
  await expect(results).toHaveAttribute('aria-pressed', 'true')
  await expect(decision('G1')).toContainText('保留 2 条')
  await expect(decision('G3')).toContainText('整组舍弃')
  const discarded = page.waitForResponse((r) => r.url().endsWith(path + '/draft'))
  await button(page, '保存').click()
  expect((await discarded).ok()).toBe(true)
  await page.reload()
  await expect(results).toHaveAttribute('aria-pressed', 'true')
  await expect(decision('G3')).toContainText('整组舍弃')
  await decision('G3')
    .getByRole('button', { name: /整组舍弃/ })
    .click()
  await expect(page.locator('#source .focused')).toHaveText('原告主张另有劳务报酬 600 元，')
  if (process.env.ADJUDICATION_RESULTS_SCREENSHOT)
    await page.screenshot({ path: process.env.ADJUDICATION_RESULTS_SCREENSHOT })
  await reopen('G3')
  await expect(page.locator('article[data-group]')).toHaveCount(1)
  await choose('G3', '保留')
  await choose('G3', '确认本组')
  await expect(decision('G3')).toContainText('保留 1 条')
  await expect(marks).toContainText(['原告主张另有劳务报酬 600 元，'])
  await reopen('G3')
  await choose('G3', '舍弃')
  await choose('G3', '确认本组')
  await expect(decision('G3')).toContainText('整组舍弃')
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
  await expect(decision('G3')).toContainText('整组舍弃')
  await expect(button(page, '改判')).toHaveCount(0)
  const result = await read()
  expect(result.submitted).toBe(true)
  expect(result.submissions).toEqual(initial.submissions)
  expect(result.items).toContainEqual(expect.objectContaining({ text: added, labels: ['SF'] }))
  expect(result.items).toContainEqual(
    expect.objectContaining({ text: '被告尚欠原告劳务报酬 11000 元，', labels: ['SF'] }),
  )
  expect(result.items.map((item) => item.text)).not.toContain('原告主张另有劳务报酬 600 元，')
})

test('提交范围不相接时可补划中间原文，拖动起止点、保存重载和重新比对沿用连续范围', async ({
  page,
}) => {
  const { initial, read, path } = await openReview(page, 'review-02')
  await page.setViewportSize({ width: 390, height: 844 })
  for (const name of ['切换文书', '保存', '定稿', '确认范围'])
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
  if (process.env.ADJUDICATION_RANGE_SCREENSHOT)
    await page.screenshot({ path: process.env.ADJUDICATION_RANGE_SCREENSHOT })
  await apply.click()
  await expect(full).not.toBeChecked()
  await expect(source).toHaveText(prefix + original)
  await button(page, '撤销').click()
  await expect(button(page, '确认范围')).toBeVisible()
  await button(page, '重做').click()
  await draw(page, gap)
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
  await apply.click()
  await button(page, '定位越界片段').click()
  await expect(full).toBeChecked()
  await expect(source.locator('.selected')).toHaveText(gap)
  await button(page, '重新比对').click()
  await page.keyboard.press('Escape')
  expect((await read()).range).toEqual(adjusted)
  await button(page, '重新比对').click()
  await button(page, '确认重新比对').click()
  await expect(button(page, '确认范围')).toBeVisible()
  expect(await read()).toMatchObject({
    range: initial.range,
    rangeConfirmed: false,
    items: initial.items,
    confirmed: [],
  })
})
