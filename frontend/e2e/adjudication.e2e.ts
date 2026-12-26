import { expect, test, type Page } from '@playwright/test'
import type { ReviewCopy } from '../src/core/adjudication'
import { draw, resize } from './selection'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const dispute = (page: Page, id: string) => page.locator('article[data-group="' + id + '"]')

async function screenshot(page: Page, path?: string) {
  if (path) await page.screenshot({ path, animations: 'disabled' })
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
  await page.getByRole('link', { name: '命题裁定' }).click()
  if (id === 'review-02') await button(page, '下一篇').click()
  await expect(page.locator('h1')).toHaveText(initial.title)
  await expect(button(page, '确认范围')).toHaveCount(0)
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
  await expect(page.getByText(/各份提交的裁判理由范围不同/)).toBeVisible()
  await expect(button(page, '拆分')).toBeEnabled()
  await expect(button(page, '调整裁判理由范围')).toBeEnabled()
  await screenshot(page, process.env.ADJUDICATION_NOTICE_SCREENSHOT)
  await button(page, '好的').click()
  await expect(button(page, '好的')).toHaveCount(0)
  await expect(button(page, '撤销')).toBeDisabled()
  await page.reload()
  await expect(cards).toHaveCount(3)
  await expect(button(page, '好的')).toHaveCount(0)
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
  await screenshot(page, process.env.ADJUDICATION_SCREENSHOT)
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

test('提交范围一致时不出现范围提醒', async ({ page }) => {
  await page.route('**/api/adjudications/review-01', async (route) => {
    const response = await route.fetch()
    const copy: ReviewCopy = await response.json()
    for (const submission of copy.submissions) submission.range = copy.range
    await route.fulfill({ response, json: copy })
  })
  await openReview(page, 'review-01')
  await expect(button(page, '好的')).toHaveCount(0)
  await expect(button(page, '采纳标注者甲')).toBeEnabled()
})

test('共享条目只限制冲突选项，禁用方案仍可预览，取消采纳与撤销恢复可用状态', async ({ page }) => {
  const { initial } = await openReview(page, 'review-01')
  const first = dispute(page, 'G1')
  const shared = first.locator('.shared')
  const adopt = (name: string) =>
    first.getByRole('button', { name: '采纳标注者' + name, exact: true })
  const blocked = first.getByRole('region', { name: '方案 B' })
  const marks = page.locator('#source [data-id]')
  await expect(button(page, '好的')).toBeVisible()
  await shared.getByRole('button', { name: '保留', exact: true }).click()
  await expect(adopt('甲')).toBeEnabled()
  await expect(adopt('丙')).toBeEnabled()
  await expect(adopt('乙')).toBeDisabled()
  await expect(adopt('乙')).toHaveAccessibleDescription(/冲突/)
  await expect(blocked.getByRole('button', { name: '保留', exact: true })).toBeDisabled()
  await adopt('乙').hover()
  await expect(page.getByRole('tooltip')).toContainText(/冲突/)
  await expect(page.locator('#source [data-preview]').first()).toHaveAttribute('data-preview', 'SM')
  await expect(marks).toHaveCount(initial.items.length + 1)
  await screenshot(page, process.env.ADJUDICATION_CONFLICT_SCREENSHOT)
  await adopt('甲').click()
  await expect(adopt('丙')).toBeDisabled()
  await expect(marks).toHaveCount(initial.items.length + 2)
  const cancel = first.getByRole('button', { name: '取消采纳标注者甲' })
  await cancel.click()
  await expect(marks).toHaveCount(initial.items.length)
  for (const source of ['甲', '乙', '丙']) await expect(adopt(source)).toBeEnabled()
  await button(page, '撤销').click()
  await expect(cancel).toBeEnabled()
  await expect(adopt('乙')).toBeDisabled()
  await button(page, '重做').click()
  await expect(adopt('乙')).toBeEnabled()
})

test('未采纳原件不限制缩短范围，越界方案禁用且仍可查看，范围内共享条目可保留', async ({ page }) => {
  const { initial } = await openReview(page, 'review-01')
  const first = dispute(page, 'G1')
  const shared = first.locator('.shared').getByRole('button', { name: '保留', exact: true })
  const plan = first.getByRole('region', { name: '方案 A' })
  const adopt = plan.getByRole('button', { name: '采纳标注者甲' })
  await button(page, '裁定结果').click()
  for (const item of initial.items.slice(0, 3))
    await page
      .locator('article[data-id]')
      .filter({ hasText: item.text })
      .getByRole('button', { name: /删除/ })
      .click()
  await button(page, '分歧比对').click()
  await button(page, '调整裁判理由范围').click()
  await resize(page, 'start', '原告已依约提供劳务，')
  await button(page, '应用范围').click()
  await expect(page.locator('#source')).toHaveText(/^原告已依约提供劳务，/)
  await expect(adopt).toBeDisabled()
  await expect(adopt).toHaveAccessibleDescription(/超出裁判理由范围/)
  await expect(plan.getByRole('button', { name: '保留', exact: true })).toBeDisabled()
  await expect(shared).toBeEnabled()
  await adopt.hover()
  await expect(page.getByRole('tooltip')).toContainText(/超出裁判理由范围/)
  await expect(page.getByRole('checkbox', { name: '显示全文' })).toBeChecked()
  await expect(page.locator('#source [data-preview]').first()).toHaveText(
    '本案中，原、被告之间系劳务合同关系，',
  )
  await screenshot(page, process.env.ADJUDICATION_OUTSIDE_SCREENSHOT)
  await button(page, '撤销').click()
  await expect(adopt).toBeEnabled()
  await button(page, '重做').click()
  await expect(adopt).toBeDisabled()
  await shared.click()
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
  await expect(group.locator('.proposal')).toContainText(labels)
  await expect(group.getByRole('button', { name: /11000 元/ })).toHaveCount(2)
  await group
    .getByRole('button', { name: /11000 元/ })
    .last()
    .click()
  await expect(page.locator('#source .focused')).toHaveText(text)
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
})

test('确认后按原序折叠，刷新后可展开改判，补划定稿后只能查看', async ({ page }) => {
  const { initial, read, path } = await openReview(page, 'review-01')
  const group = (id: string) => dispute(page, id)
  const comparison = button(page, '分歧比对')
  const summary = (id: string) => group(id).getByRole('button', { name: /第\s*\d+\s*组/ })
  const collapsed = async (id: string, text: string) => {
    await expect(summary(id)).toContainText(text)
    await expect(summary(id)).toHaveAttribute('aria-expanded', 'false')
    await expect(group(id).locator('.proposal').first()).toBeHidden()
  }
  const expand = async (id: string) => {
    await summary(id).click()
    await expect(summary(id)).toHaveAttribute('aria-expanded', 'true')
    await expect(group(id).getByText('原始方案')).toBeVisible()
    await expect(group(id).getByText('当前裁定')).toBeVisible()
    await expect(group(id).locator('.proposal').first()).toBeVisible()
  }
  const results = button(page, '裁定结果')
  const choose = (id: string, name: string) =>
    group(id).getByRole('button', { name, exact: true }).click()
  const marks = page.locator('#source [data-id]')
  await expect(marks).toHaveCount(initial.items.length)
  await expect(button(page, '好的')).toBeVisible()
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
  await collapsed('G1', '已采纳方案 B')
  await expect(page.getByText('已确认 1 / 3')).toBeVisible()
  await expect(page.locator('article[data-group]')).toContainText(['第 1 组', '第 2 组', '第 3 组'])
  await button(page, '撤销').click()
  await expect(group('G1').getByRole('button', { name: '确认本组' })).toBeEnabled()
  await button(page, '重做').click()
  await collapsed('G1', '已采纳方案 B')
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
  await collapsed('G1', '已采纳方案 B')
  await expand('G1')
  await expect(group('G1').locator('.proposal')).toHaveCount(3)
  await summary('G1').click()
  await collapsed('G1', '已采纳方案 B')
  await expand('G1')
  await choose('G1', '改判')
  await expect(group('G1').getByRole('button', { name: '采纳标注者甲' })).toBeDisabled()
  await choose('G1', '取消采纳标注者乙')
  await choose('G1', '采纳标注者甲')
  await expect(marks).toContainText([
    '本案中，原、被告之间系劳务合同关系，',
    '原告已依约提供劳务，',
  ])
  await group('G1')
    .getByRole('region', { name: '方案 A' })
    .getByRole('button', { name: '移除' })
    .click()
  await choose('G1', '确认本组')
  await collapsed('G1', '自定义保留 1 条')
  const conflict = group('G2').getByRole('button', { name: '保留', exact: true })
  await conflict.last().click()
  await expect(conflict).toBeDisabled()
  await expect(conflict).toHaveAccessibleDescription(/冲突/)
  await expect(group('G2').getByRole('button', { name: '采纳标注者甲、标注者丙' })).toBeDisabled()
  await choose('G2', '移除')
  await choose('G2', '采纳标注者甲、标注者丙')
  await choose('G2', '确认本组')
  await expect(group('G3').getByRole('button', { name: '确认本组' })).toBeDisabled()
  await choose('G3', '舍弃')
  await expect(group('G3')).toContainText('拟舍弃')
  await choose('G3', '确认本组')
  await expect(comparison).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByText('已确认 3 / 3')).toBeVisible()
  await collapsed('G3', '已舍弃')
  const discarded = page.waitForResponse((r) => r.url().endsWith(path + '/draft'))
  await button(page, '保存').click()
  expect((await discarded).ok()).toBe(true)
  await page.reload()
  await expect(comparison).toHaveAttribute('aria-pressed', 'true')
  await collapsed('G1', '自定义保留 1 条')
  await collapsed('G2', '已采纳方案 A')
  await collapsed('G3', '已舍弃')
  await screenshot(page, process.env.ADJUDICATION_COLLAPSED_SCREENSHOT)
  await expand('G3')
  await screenshot(page, process.env.ADJUDICATION_EXPANDED_SCREENSHOT)
  await choose('G3', '改判')
  await choose('G3', '保留')
  await choose('G3', '确认本组')
  await collapsed('G3', '已采纳方案 A')
  await expect(marks).toContainText(['原告主张另有劳务报酬 600 元，'])
  await expand('G3')
  await choose('G3', '改判')
  await choose('G3', '舍弃')
  await choose('G3', '确认本组')
  await collapsed('G3', '已舍弃')
  await results.click()
  await expect(page.getByText('已确认的决定')).toHaveCount(0)
  await expect(button(page, '改判')).toHaveCount(0)
  await expect(page.locator('article[data-id]')).toHaveCount(initial.items.length + 2)
  await screenshot(page, process.env.ADJUDICATION_RESULTS_SCREENSHOT)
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
  await expect(button(page, '好的')).toHaveCount(0)
  await comparison.click()
  await collapsed('G3', '已舍弃')
  await expand('G3')
  await expect(button(page, '改判')).toHaveCount(0)
  const result = await read()
  expect(result.submitted).toBe(true)
  expect(result.submissions).toEqual(initial.submissions)
  expect(result.items).toContainEqual(expect.objectContaining({ text: added, labels: ['SF'] }))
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
