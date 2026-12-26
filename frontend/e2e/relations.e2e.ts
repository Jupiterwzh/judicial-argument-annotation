import { randomUUID } from 'node:crypto'
import { expect, test as base, type Locator, type Page, type Route } from '@playwright/test'
import type { RelationCopy } from '../src/core/relations'

function controls(page: Page) {
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const editor = page.getByRole('region', { name: '关系编辑' })
  const ledger = page.locator('.ledger')
  const command = (name: string) =>
    page.locator('.commands').getByRole('button', { name, exact: true })
  const deletion = page.getByRole('dialog', { name: '确认删除关系' })
  const node = (id: string) => page.locator(`[data-node][data-refs~="${id}"]`)
  const part = (id: string) => page.locator(`[data-ref="${id}"]`)
  const entry = (id: string) => page.locator(`.entry[data-id="${id}"]`)
  const source = (id: string) => page.locator(`#source [data-id="${id}"]`)
  async function begin(first: string, ...rest: string[]) {
    await entry(first).click()
    for (const id of rest) await entry(id).click({ modifiers: ['Shift'] })
    await button('新建关系').click()
  }
  async function connect(from: string, to: string) {
    await part(from).hover()
    await part(from).locator('[data-port]').dragTo(part(to))
  }
  async function dragOverInvalidTarget(from: string, to: string) {
    await part(from).hover()
    await part(from).locator('[data-port]').hover()
    await page.mouse.down()
    const box = (await part(to).boundingBox())!
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 5 })
    await expect(part(from).locator('.role')).toHaveText('起点')
    await expect(part(to)).not.toHaveClass(/candidate|target/)
    await expect(part(to)).toHaveCSS('opacity', /^0\./)
    await expect(part(to).locator('.role')).toHaveCount(0)
  }
  async function create(id: string, formula: string) {
    await expect(editor).toContainText(formula)
    await expect(editor).toHaveCSS('position', /^(absolute|fixed)$/)
    await expect(button('确认新建')).toBeEnabled()
    await expect(editor).not.toContainText(/未确认，不随草稿保存|不影响其他关系/)
    await expect(button('确认新建')).toBeInViewport({ ratio: 1 })
    await button('确认新建').click()
    await expect(editor).toHaveCount(0)
    await expect(page.locator('svg [data-preview]')).toHaveCount(0)
    await expect(node(id)).toBeVisible()
  }
  return {
    button,
    editor,
    ledger,
    command,
    deletion,
    node,
    part,
    entry,
    source,
    begin,
    connect,
    dragOverInvalidTarget,
    create,
  }
}

const test = base.extend<{ workbench: ReturnType<typeof controls> }>({
  workbench: async ({ page, request }, use) => {
    const versions = new Map<string, number>()
    const written = new Map<string, RelationCopy>()
    for (const id of ['relation-01', 'relation-02']) {
      const path = '/api/relations/' + id
      const original: RelationCopy = await (await request.get(path)).json()
      expect(original).toMatchObject({ id, submitted: false, rows: [], nextNumber: 1 })
      if (id === 'relation-01') expect(original.items).toHaveLength(13)
      versions.set(path, original.version)
    }
    await page.route('**/api/relations/*/{draft,submit,withdraw}', async (route) => {
      const req = route.request()
      const path = new URL(req.url()).pathname.replace(/\/[^/]+$/, '')
      if (!versions.has(path) || req.postDataJSON().version !== versions.get(path)) {
        return route.abort()
      }
      const response = await route.fetch()
      if (response.ok()) {
        const copy: RelationCopy = await response.json()
        versions.set(path, copy.version)
        written.set(path, copy)
      }
      await route.fulfill({ response })
    })
    try {
      await page.goto('/')
      await page.getByRole('link', { name: '关系标注' }).click()
      await expect(page.locator('.basis .entry')).toHaveCount(13)
      await use(controls(page))
    } finally {
      for (const [path, copy] of written) {
        let version = copy.version
        if (copy.submitted) {
          const result = await request.post(path + '/withdraw', {
            headers: { 'Idempotency-Key': randomUUID() },
            data: { binding: copy.binding, version },
          })
          await expect(result).toBeOK()
          version = (await result.json()).version
        }
        const result = await request.put(path + '/draft', {
          headers: { 'Idempotency-Key': randomUUID() },
          data: { binding: copy.binding, version, rows: [], nextNumber: 1 },
        })
        await expect(result).toBeOK()
      }
    }
  },
})

const graphStroke = 'rgb(82, 105, 125)'
const graphInk = 'rgb(23, 47, 68)'

test.use({ viewport: { width: 1366, height: 768 } })

test(
  '内置和扩展关系的接口只提供图示策略，不指定颜色和线型',
  { tag: '@extension' },
  async ({ request }) => {
    const copy: RelationCopy = await (await request.get('/api/relations/relation-01')).json()
    expect(copy.types.map((type) => type.code)).toEqual(
      expect.arrayContaining(['S', 'EX', 'PAR', 'TRI']),
    )
    for (const type of copy.types) {
      expect(type).not.toHaveProperty('color')
      expect(type).not.toHaveProperty('dashed')
    }
  },
)

function groupLinks(page: Page) {
  const links = page.locator('[data-link="R1"] polyline:not(.link-hit)')
  async function expectMembers() {
    await expect(links).toHaveCount(3)
    for (const line of await links.all()) await expect(line).toHaveCSS('stroke', graphStroke)
    await expect(page.locator('[data-link="R1"] [marker-end]')).toHaveCount(0)
    await expect
      .poll(() =>
        links.evaluateAll((lines: SVGPolylineElement[]) =>
          lines
            .map((line) => {
              const point = line.points.getItem(0).matrixTransform(line.getScreenCTM()!)
              return Array.from(document.querySelectorAll('[data-ref] .face'))
                .find((face) => {
                  const box = face.getBoundingClientRect()
                  return (
                    Math.max(
                      box.left - point.x,
                      point.x - box.right,
                      box.top - point.y,
                      point.y - box.bottom,
                    ) < 1
                  )
                })
                ?.closest('[data-ref]')
                ?.getAttribute('data-ref')
            })
            .sort(),
        ),
      )
      .toEqual(['P4', 'P5', 'P8'])
  }
  return { links, expectMembers }
}

test(
  '新增并列关系可追加第三个成员，重载后保留所有连线和读法',
  { tag: '@extension' },
  async ({ page, workbench }) => {
    const { begin, button, create, entry, node } = workbench
    const legend = page.getByLabel('图例').locator('span').filter({ hasText: '并列' }).locator('b')
    await expect(legend).toContainText('PAR')
    await expect(legend).toHaveCSS('color', graphInk)
    const { links, expectMembers } = groupLinks(page)
    await begin('P4', 'P5')
    await button('并列').click()
    await button('添加成员').click()
    await entry('P8').click()
    await expect(node('R1')).toHaveAttribute('data-preview', /.*/)
    await expect(node('R1')).toContainText('PAR')
    await expectMembers()
    await expect(links.first()).not.toHaveCSS('stroke-dasharray', 'none')
    await create('R1', 'PAR(P4,P5,P8)')
    await button('保存').click()
    await expect(page.locator('.commands .status')).toContainText('已保存')
    await page.reload()
    await expect(entry('R1')).toContainText('PAR(P4,P5,P8)')
    await expect(node('R1')).toContainText('PAR')
    await expectMembers()
    await expect(links.first()).toHaveCSS('stroke-dasharray', 'none')
    await entry('R1').hover()
    await expect(page.getByRole('tooltip')).toHaveText('并列（成员 P4、P5、P8）')
  },
)

test(
  '固定三元关系只接受三个命题，图例、预览、确认与重载均绘制配置的圆圈减号',
  { tag: '@extension' },
  async ({ page, workbench }) => {
    const { begin, button, create, entry, node } = workbench
    const { links, expectMembers } = groupLinks(page)
    const legend = page
      .getByLabel('图例')
      .locator('span')
      .filter({ hasText: '三元' })
      .locator('img')
    const icon = node('R1').locator('image')
    async function expectMinus(image: Locator) {
      await expect(image).toBeVisible()
      await expect
        .poll(() =>
          image.evaluate((element: HTMLImageElement | SVGImageElement) => {
            const canvas = document.createElement('canvas')
            const ctx = canvas.getContext('2d')!
            ctx.drawImage(element, 0, 0, 24, 24)
            const ink = (x: number, y: number) => ctx.getImageData(x, y, 1, 1).data[3] > 128
            return [ink(12, 2), ink(2, 12), ink(12, 7), ink(8, 12), ink(12, 12), ink(16, 12)]
          }),
        )
        .toEqual([true, true, false, true, true, true])
    }
    await expectMinus(legend)
    await begin('P4', 'P5', 'P8', 'P6')
    await expect(button('三元')).toHaveCount(0)
    await button('取消').click()
    await begin('P8', 'P4')
    await button('三元').click()
    await expect(button('确认新建')).toBeDisabled()
    await expect(node('R1')).toHaveCount(0)
    await button('参数 3').click()
    await entry('P5').click()
    await expect(button('添加成员')).toHaveCount(0)
    await expect(button('调换方向')).toHaveCount(0)
    await expect(node('R1')).toHaveAttribute('data-preview', /.*/)
    await expectMinus(icon)
    await expectMembers()
    await expect(links.first()).not.toHaveCSS('stroke-dasharray', 'none')
    await create('R1', 'TRI(P8,P4,P5)')
    await page.keyboard.press('Escape')
    await expectMinus(icon)
    await expectMembers()
    await expect(links.first()).toHaveCSS('stroke-dasharray', 'none')
    await button('保存').click()
    await expect(page.locator('.commands .status')).toContainText('已保存')
    await page.reload()
    await expect(entry('R1')).toContainText('TRI(P8,P4,P5)')
    await expectMinus(legend)
    await expectMinus(icon)
    await expectMembers()
  },
)

test(
  '仅在规则中新增举例关系即可选参、预览、保存和重载',
  { tag: '@extension' },
  async ({ page, workbench }) => {
    const { begin, button, create, entry, node } = workbench
    const legend = page.getByLabel('图例').locator('span').filter({ hasText: '举例' })
    await expect(legend).toContainText('EX')
    await expect(legend).toHaveAttribute('title', '以个别判断举例说明一般判断。')
    await expect(legend.locator('b')).toHaveCSS('color', graphInk)
    await begin('P4', 'P5')
    await expect(button('举例')).toHaveCount(0)
    await button('取消').click()
    await begin('P4', 'P2')
    await button('举例').click()
    await expect(button('参数 1')).toContainText('实例')
    await expect(button('参数 2')).toContainText('通则')
    await expect(node('R1')).toHaveAttribute('data-preview', /.*/)
    await expect(node('R1')).toContainText('EX')
    const arrow = page.locator('[data-link="R1"] polyline[marker-end]')
    await expect(arrow).toBeVisible()
    await expect(arrow).toHaveCSS('stroke', graphStroke)
    await expect(arrow).not.toHaveCSS('stroke-dasharray', 'none')
    await create('R1', 'EX(P4,P2)')
    await page.keyboard.press('Escape')
    await expect(arrow).toHaveCSS('stroke', graphStroke)
    await expect(arrow).toHaveCSS('stroke-dasharray', 'none')
    await entry('R1').hover()
    await expect(page.getByRole('tooltip')).toHaveText('P4 举例说明 P2')
    await button('保存').click()
    await expect(page.locator('.commands .status')).toContainText('已保存')
    await page.reload()
    await expect(entry('R1')).toContainText('EX(P4,P2)')
    await expect(node('R1')).toContainText('EX')
    await expect(arrow).toHaveCSS('stroke', graphStroke)
    await expect(arrow).toHaveCSS('stroke-dasharray', 'none')
  },
)

test('切换前阻止丢弃未确认编辑，草稿保存失败时保留当前文书和改动', async ({ page, workbench }) => {
  const { button, begin, create, entry } = workbench
  await begin('P4', 'P5')
  await expect(button('下一篇')).toBeDisabled()
  await expect(button('切换文书')).toBeDisabled()
  await create('R1', 'S(P4,P5)')
  await page.route(
    '**/api/relations/relation-01/draft',
    (route) => route.fulfill({ status: 422, json: { message: '草稿未通过校验' } }),
    { times: 1 },
  )
  await button('下一篇').click()
  await expect(page.getByText('草稿未通过校验')).toBeVisible()
  await expect(page.getByText('1 / 2', { exact: true })).toBeVisible()
  await expect(entry('R1')).toContainText('S(P4,P5)')
  await expect(button('撤销')).toBeEnabled()
})

test('箭头和列表切换文书时分别保存同号关系，刷新、提交和撤回仅影响当前篇', async ({
  page,
  workbench,
}) => {
  const { button, begin, create, entry, node } = workbench
  const status = page.locator('.commands .status')
  const previous = button('上一篇')
  const next = button('下一篇')
  await expect(previous).toBeDisabled()
  await begin('P4', 'P5')
  await create('R1', 'S(P4,P5)')
  await next.click()
  await expect(page.getByText('2 / 2', { exact: true })).toBeVisible()
  await expect(next).toBeDisabled()
  await expect(button('撤销')).toBeDisabled()
  await expect(entry('P13')).toHaveCount(0)
  await expect(node('P13')).toHaveCount(0)
  await expect(entry('R1')).toHaveCount(0)
  await begin('P5', 'P6')
  await create('R1', 'S(P5,P6)')
  await button('保存').click()
  await expect(status).toHaveText('已保存')
  await page.reload()
  await expect(entry('R1')).toContainText('S(P5,P6)')
  await button('提交').click()
  await button('确认提交').click()
  await expect(status).toHaveText('已提交')
  await previous.click()
  await expect(entry('R1')).toContainText('S(P4,P5)')
  await expect(node('P13')).toBeVisible()
  await expect(button('提交')).toBeEnabled()
  await button('切换文书').click()
  const second = page.getByRole('listbox').getByRole('option', { name: /陈某与林某/ })
  await expect(second).toContainText('已提交')
  await second.click()
  await expect(entry('R1')).toContainText('S(P5,P6)')
  await expect(button('保存')).toHaveCount(0)
  await button('撤回提交').click()
  await button('确认撤回').click()
  await expect(button('提交')).toBeEnabled()
  await previous.click()
  await expect(entry('R1')).toContainText('S(P4,P5)')
})

test('原文居中显示标题，切换全文保留命题和裁判理由前后文', async ({ page, workbench, request }) => {
  const { button, source } = workbench
  const copy: RelationCopy = await (await request.get('/api/relations/relation-01')).json()
  const text = page.locator('#source')
  const full = page.getByRole('checkbox', { name: '显示全文' })
  const heading = page.getByRole('heading', { level: 1, name: copy.title })
  await expect(page.locator('.commands')).not.toContainText(copy.title)
  await button('原文').click()
  await expect(heading).toHaveCSS('text-align', 'center')
  await expect(full).not.toBeChecked()
  const reasons = Array.from(copy.text).slice(copy.range.start, copy.range.end).join('')
  await expect(text).toHaveText(reasons)
  await full.check()
  await expect(text).toHaveText(copy.text)
  await source('P4').click()
  await expect(workbench.node('P4')).toHaveClass(/active/)
  await button('命题列表').click()
  await button('原文').click()
  await expect(full).toBeChecked()
  await full.uncheck()
  await expect(text).toHaveText(reasons)
  await button('下一篇').click()
  await expect(button('上一篇')).toBeEnabled()
  await button('原文').click()
  await expect(page.locator('h1')).toContainText('陈某与林某')
  await expect(text).not.toContainText('余某')
})

test('命题列表、图上提示与原文只展示最具体的标签', async ({ page, workbench }) => {
  const { entry, part, button, source } = workbench
  await expect(entry('P3').locator('.tag')).toHaveText(['GM-L 法律条文'])
  await expect(entry('P4').locator('.tag')).toHaveText(['SM 个别规范判断'])
  await part('P3').hover()
  await expect(part('P3')).toHaveAccessibleName(/^P3 GM-L /)
  const preview = page.locator('.graph-preview')
  await expect(preview).toContainText('GM-L')
  await expect(preview).not.toContainText('GM ·')
  await part('P4').hover()
  await expect(preview).toContainText('SM')
  await button('原文').click()
  await expect(source('P3')).toHaveAttribute('title', 'P3　法律条文')
  await expect(source('P4')).toHaveAttribute('title', 'P4　个别规范判断')
  await button('下一篇').click()
  await expect(page.locator('.basis .tag')).toContainText(['SM-C 合同及合同解释'])
})

test('选择工具单击替换、Shift 增减，允许逆序匹配并按选择顺序预填支持', async ({
  page,
  workbench,
}) => {
  const { button, entry, node, editor, create } = workbench
  const add = button('新建关系')
  const group = page.getByRole('combobox', { name: '切换论证图' })
  await expect(group).toBeEnabled()
  await group.press('r')
  await expect(button('选择')).toHaveAttribute('aria-pressed', 'true')
  await expect(add).toHaveCount(0)
  await node('P5').click()
  await entry('P2').click()
  await expect(node('P5')).not.toHaveClass(/active/)
  await expect(add).toHaveCount(0)
  await node('P4').click({ modifiers: ['Shift'] })
  await expect(add).toBeEnabled()
  await expect(editor).toHaveCount(0)
  await entry('P4').click({ modifiers: ['Shift'] })
  await expect(add).toHaveCount(0)
  await entry('P4').click({ modifiers: ['Shift'] })
  await page.keyboard.press('Enter')
  await expect(editor.locator('header strong')).toHaveText('S(P2,P4)')
  await button('匹配').click()
  await create('R1', 'M(P4,P2)')
})

test('快速新建悬停可选命题和关系时沿用选择工具反馈，移开即恢复', async ({ page, workbench }) => {
  const { button, part, entry, begin, create } = workbench
  await begin('P4', 'P5')
  await create('R1', 'S(P4,P5)')
  await page.keyboard.press('Escape')
  const face = part('P6').locator('.face')
  const hit = part('R1').locator(':scope > circle.hit')
  const preview = page.locator('.graph-preview')
  const blank = () => page.locator('.drawing svg').hover({ position: { x: 5, y: 5 } })
  await blank()
  const normalP = await face.evaluate((el) => getComputedStyle(el).fill)
  const normalR = await hit.evaluate((el) => getComputedStyle(el).fill)
  await part('P6').hover()
  const hoverP = await face.evaluate((el) => getComputedStyle(el).fill)
  await part('R1').hover()
  const hoverR = await hit.evaluate((el) => getComputedStyle(el).fill)
  expect(hoverP).not.toBe(normalP)
  expect(hoverR).not.toBe(normalR)

  await button('快速新建').click()
  await part('R1').hover()
  await expect(part('R1')).toHaveCSS('opacity', /^0\./)
  await expect(hit).toHaveCSS('fill', normalR)
  await expect(preview).toHaveCount(0)
  await part('P6').hover()
  await expect(face).toHaveCSS('fill', hoverP)
  await expect(preview).toContainText('P6')
  await blank()
  await expect(face).toHaveCSS('fill', normalP)
  await entry('P6').click()
  await part('R1').hover()
  await expect(hit).toHaveCSS('fill', hoverR)
  await expect(preview).toContainText('S(P4,P5)')
  await blank()
  await expect(hit).toHaveCSS('fill', normalR)
  await expect(preview).toHaveCount(0)
})

test('快速新建继承选择、按序限定类型，支持增减多元成员和分层取消', async ({ page, workbench }) => {
  const { button, part, entry, editor, create } = workbench
  const confirm = button('确认选择')
  const quick = button('快速新建')
  const face = part('P4').locator('.face')
  await expect(face).toBeVisible()
  const normal = await face.evaluate((el) => getComputedStyle(el).fill)
  await entry('P2').click()
  await page.keyboard.press('r')
  await expect(face).toHaveCSS('fill', normal)
  await expect(quick).toHaveAttribute('aria-pressed', 'true')
  await expect(confirm).toBeDisabled()
  await expect(part('P2').locator('.role')).toHaveText('起点')
  await part('P4').hover()
  await expect(part('P4')).toHaveClass(/candidate/)
  await expect(page.locator('svg.quick line')).toHaveCount(0)
  await part('P4').click()
  await expect(confirm).toBeEnabled()
  await confirm.click()
  await expect(editor).toContainText('S(P2,P4)')
  await expect(button('匹配')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(editor).toHaveCount(0)
  await expect(confirm).toBeEnabled()
  await entry('P4').click()
  await expect(confirm).toBeDisabled()
  await button('清空选择').click()
  await expect(quick).toHaveAttribute('aria-pressed', 'true')
  await expect(part('P2').locator('.role')).toHaveCount(0)
  for (const id of ['P8', 'P5', 'P4']) await entry(id).click()
  await expect(editor).toHaveCount(0)
  await page.keyboard.press('Enter')
  await button('同一').click()
  await expect(entry('R1')).toHaveCount(0)
  await create('R1', 'I(P8,P5,P4)')
  await expect(quick).toHaveAttribute('aria-pressed', 'true')
  await expect(confirm).toBeDisabled()
  await entry('P6').click()
  await page.keyboard.press('Escape')
  await expect(quick).toHaveAttribute('aria-pressed', 'true')
  await expect(part('P6').locator('.role')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(button('选择')).toHaveAttribute('aria-pressed', 'true')
})

test('快速新建无跟随鼠标的虚线，撤选后按原顺序预览', async ({ page, workbench }) => {
  const { button, part, editor } = workbench
  await button('快速新建').click()
  for (const id of ['P5', 'P4', 'P8', 'P8']) {
    await part(id).click()
    await part('P9').hover()
    await expect(page.locator('svg.quick line, svg [data-preview]')).toHaveCount(0)
  }
  await expect(part('P5').locator('.role')).toHaveText('起点')
  await button('确认选择').click()
  await expect(editor.locator('header strong')).toHaveText('S(P5,P4)')
  await expect(page.locator('[data-link="R1"][data-preview]')).toHaveCount(2)
})

test('内置关系使用蓝灰连线和墨色箭头与图例，预览为虚线，合框保留选中高亮', async ({
  page,
  workbench,
}) => {
  const { begin, button, node, create } = workbench
  await begin('P4', 'P2')
  await expect(page.locator('svg marker path')).toHaveCSS('fill', graphInk)
  for (const name of ['支持', '反对', '匹配', '组合', '同一']) {
    const mark = page.getByLabel('图例').locator('span').filter({ hasText: name }).locator('b')
    await expect(mark).toHaveCSS('color', graphInk)
  }
  for (const name of ['支持', '反对', '匹配', '组合']) {
    await button(name).click()
    const stroke = page.locator('[data-link="R1"] polyline:not(.link-hit)').first()
    await expect(stroke).toHaveCSS('stroke', graphStroke)
    await expect(stroke).not.toHaveCSS('stroke-dasharray', 'none')
  }
  await button('同一').click()
  const frame = node('R1').locator('.frame')
  await expect(frame).toHaveCSS('stroke', 'rgb(8, 111, 105)')
  await expect(frame).not.toHaveCSS('stroke-dasharray', 'none')
  await create('R1', 'I(P4,P2)')
  await page.keyboard.press('Escape')
  await expect(frame).toHaveCSS('stroke', graphStroke)
  await expect(frame).toHaveCSS('stroke-dasharray', 'none')
})

test('新建预览复用正式图形，随方向和类型更新，参数不全时移除', async ({ page, workbench }) => {
  const { begin, button, node, part, entry } = workbench
  const links = page.locator('[data-link="R1"][data-preview]')
  const arrow = links.locator('polyline[marker-end]')
  const preview = page.locator('[data-node][data-preview][data-refs~="R1"]')
  async function expectArrowAt(id: string) {
    await expect
      .poll(() =>
        arrow.evaluate((el: SVGPolylineElement, target) => {
          const rect = document.querySelector<SVGRectElement>(`[data-ref="${target}"] .face`)!
          const end = el.points.getItem(el.points.numberOfItems - 1).matrixTransform(el.getCTM()!)
          const { x, y } = end.matrixTransform(rect.getCTM()!.inverse())
          const box = rect.getBBox()
          return Math.max(box.x - x, x - box.x - box.width, box.y - y, y - box.y - box.height)
        }, id),
      )
      .toBeCloseTo(0, 1)
  }
  await expect(part('P8')).toBeVisible()
  const before = await part('P8').locator('.face').boundingBox()
  await begin('P4', 'P5')
  await expect(preview.locator('.solid')).toBeVisible()
  await expect(links).toHaveCount(2)
  await expect(arrow).not.toHaveCSS('stroke-dasharray', 'none')
  await expect(arrow).toHaveCSS('pointer-events', 'none')
  await expect(preview.locator('.solid')).toHaveCSS('pointer-events', 'none')
  await expect(preview.locator('[tabindex="0"], [data-port]')).toHaveCount(0)
  await expectArrowAt('P5')
  await button('调换方向').click()
  await expectArrowAt('P4')
  await button('反对').click()
  await expect(preview.locator('.hollow')).toBeVisible()
  await button('组合').click()
  await expect(preview.locator('.plus')).toBeVisible()
  await expect(arrow).toHaveCount(0)
  await button('添加成员').click()
  await expect(page.locator('svg [data-preview]')).toHaveCount(0)
  await entry('P8').click()
  await expect(links).toHaveCount(3)
  await expect(entry('R1')).toHaveCount(0)
  await button('同一').click()
  await expect(preview.locator('.frame')).toBeVisible()
  await expect(links).toHaveCount(0)
  await button('参数 3').click()
  await part('P6').click()
  await expect(preview).toHaveAttribute('data-refs', /P6/)
  await expect(preview).not.toHaveAttribute('data-refs', /P8/)
  await button('取消').click()
  await expect(node('R1')).toHaveCount(0)
  await expect(page.locator('[data-node]')).toHaveCount(13)
  expect(await part('P8').locator('.face').boundingBox()).toEqual(before)
})

test('先前的支持校验迟到时，不覆盖反对预览或确认结果', async ({ page, workbench }) => {
  const { begin, button, node, entry, create } = workbench
  let capture!: (route: Route) => void
  const delayed = new Promise<Route>((resolve) => {
    capture = resolve
  })
  await page.route('**/api/relations/*/preview', capture, { times: 1 })
  await begin('P4', 'P5')
  const route = await delayed
  const response = await route.fetch()
  await expect(response).toBeOK()
  await button('反对').click()
  await expect(node('R1').locator('.hollow')).toBeVisible()
  await route.fulfill({ response })
  await (await route.request().response())!.finished()
  await expect(node('R1').locator('.hollow')).toBeVisible()
  await create('R1', 'A(P4,P5)')
  await expect(entry('R1')).toContainText('A(P4,P5)')
  await expect(node('R1').locator('.hollow')).toBeVisible()
  await expect(page.locator('[data-link="R1"] polyline[marker-end]')).toHaveCSS(
    'stroke-dasharray',
    'none',
  )
})

test('编辑预览替换原图元，取消还原，确认后才更新列表', async ({ page, workbench }) => {
  const { begin, button, node, entry, command, create } = workbench
  await begin('P4', 'P5')
  await create('R1', 'S(P4,P5)')
  await button('缩小论证图').click()
  const original = await node('R1').getAttribute('transform')
  const face = node('P9').locator('.face')
  const unaffected = await face.boundingBox()
  for (const action of ['取消', '确认修改']) {
    await command('修改').click()
    await button('反对').click()
    await expect(node('R1')).toHaveCount(1)
    await expect(node('R1').locator('.hollow')).toBeVisible()
    await expect(page.locator('[data-link="R1"]')).toHaveCount(2)
    await expect(page.locator('[data-link="R1"][data-preview]')).toHaveCount(2)
    await expect(entry('R1')).toContainText('S(P4,P5)')
    expect(await face.boundingBox()).toEqual(unaffected)
    await button(action).click()
    await expect(page.locator('svg [data-preview]')).toHaveCount(0)
    if (action === '取消') {
      await expect(node('R1').locator('.solid')).toBeVisible()
      await expect(node('R1')).toHaveAttribute('transform', original!)
      await expect(entry('R1')).toContainText('S(P4,P5)')
    }
  }
  await expect(node('R1').locator('.hollow')).toBeVisible()
  await expect(entry('R1')).toContainText('A(P4,P5)')
})

test('修改支持引用的组合时仅显示合法类型，实际更换成员才提示复核', async ({ workbench }) => {
  const { begin, button, command, create, editor, entry } = workbench
  await begin('P4', 'P5')
  await button('组合').click()
  await create('R1', 'J(P4,P5)')
  await begin('R1', 'P2')
  await button('支持').click()
  await create('R2', 'S(J(P4,P5),P2)')

  await entry('R1').click()
  await command('修改').click()
  const types = editor.getByRole('group', { name: '关系类型' }).locator('[aria-pressed]')
  await expect(types).toHaveText(['组合'])
  await expect(editor).not.toContainText('保留，请复核')
  await expect(button('确认修改')).toBeDisabled()
  await button('参数 2').click()
  await entry('P8').click()
  await expect(editor).toContainText('保留，请复核')
  await expect(editor).toContainText('S(J(P4,P8),P2)')
  await expect(button('确认修改')).toBeEnabled()
  await button('参数 2').click()
  await entry('P5').click()
  await expect(editor).toContainText('J(P4,P5)')
  await expect(editor).not.toContainText('保留，请复核')
  await expect(button('确认修改')).toBeDisabled()
})

test('快速新建禁止从支持出发，无后续时只弹窗，已占用的二元选择仍可扩展', async ({
  page,
  workbench,
}) => {
  const { button, entry, editor, part, create } = workbench
  await workbench.begin('P4', 'P5')
  await create('R1', 'S(P4,P5)')
  await button('快速新建').click()
  await expect(part('R1')).toHaveCSS('opacity', /^0\./)
  await expect(part('R1')).not.toHaveClass(/candidate/)
  await entry('P4').click()
  await entry('P5').click()
  await expect(button('确认选择')).toBeDisabled()
  await entry('P8').click()
  await expect(button('确认选择')).toBeEnabled()
  await button('清空选择').click()
  await entry('P6').click()
  await expect(part('R1')).toHaveClass(/candidate/)
  await part('R1').click()
  await expect(editor).toContainText('A(P6,S(P4,P5))')
  await expect(entry('R2')).toHaveCount(0)
  await create('R2', 'A(P6,S(P4,P5))')
  await page.keyboard.press('v')
  await expect(button('选择')).toHaveAttribute('aria-pressed', 'true')
})

test('论证图操作提示按需展开，点击固定后可用 Esc 关闭', async ({ page, workbench }) => {
  const help = workbench.button('论证图操作提示')
  const tip = page.getByRole('tooltip').filter({ hasText: '论证图操作提示' })
  await expect(help).toBeVisible()
  await expect(tip).toBeHidden()
  await help.hover()
  await expect(tip).toBeInViewport({ ratio: 1 })
  for (const action of ['连接点', '节点', '框选', 'Shift', '右键', '空格', '滚轮']) {
    await expect(tip).toContainText(action)
  }
  const group = page.getByRole('combobox', { name: '切换论证图' })
  await group.hover()
  await expect(tip).toBeHidden()
  await help.click()
  await group.hover()
  await expect(tip).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(tip).toBeHidden()
  await page.setViewportSize({ width: 390, height: 760 })
  await help.click()
  await expect(tip).toBeInViewport({ ratio: 1 })
  await workbench.button('平移').click()
  await help.click()
  await expect(tip).toContainText('选择')
  await expect(tip).not.toContainText('连接点')
  await expect(tip).toBeInViewport({ ratio: 1 })
  await workbench.button('快速新建').click()
  await help.click()
  await expect(tip).toContainText('快速新建')
  await expect(tip).not.toContainText('连接点')
  await expect(tip).toBeInViewport({ ratio: 1 })
})

test('新建和修改关系时，浮窗可移动，选参不挤压画布', async ({ page, workbench }) => {
  const { button, editor, entry, command, connect, create } = workbench
  const canvas = page.locator('svg[aria-label="论证图画布"]')
  const before = await canvas.boundingBox()
  async function expectOverlay(action = '确认新建') {
    await expect(editor).toBeInViewport({ ratio: 1 })
    await expect(button(action)).toBeInViewport({ ratio: 1 })
    expect(await canvas.boundingBox()).toEqual(before)
  }
  async function dragEditor() {
    const box = (await editor.boundingBox())!
    const header = editor.locator('header')
    await header.dragTo(header, {
      sourcePosition: { x: 120, y: 12 },
      targetPosition: { x: box.x > before!.x + 60 ? 60 : 180, y: 12 },
    })
    expect((await editor.boundingBox())!.x).not.toBe(box.x)
  }
  await workbench.begin('P4', 'P5')
  await expectOverlay()
  await button('组合').click()
  await expect(editor).toContainText('J(P4,P5)')
  await button('参数 2').click()
  await expectOverlay()
  await entry('P8').click()
  await expect(editor).toContainText('J(P4,P8)')
  await dragEditor()
  await expectOverlay()
  await button('取消').click()

  await connect('P4', 'P5')
  await expectOverlay()
  await button('组合').click()
  await create('R1', 'J(P4,P5)')
  await command('修改').click()
  await expectOverlay('确认修改')
  await dragEditor()
  await button('参数 2').click()
  await entry('P8').click()
  await expect(editor).toContainText('J(P4,P8)')
  await expectOverlay('确认修改')
  await button('取消').click()
  await workbench.begin('R1', 'P2')
  await expectOverlay()
  await button('匹配').click()
  await create('R2', 'M(J(P4,P5),P2)')
})

test('选中关系后各屏宽仍能使用文书导航、编辑和提交按钮', async ({ page, workbench }) => {
  const { begin, create, entry, command } = workbench
  await begin('P4', 'P5')
  await create('R1', 'S(P4,P5)')
  await entry('R1').click()
  await expect(command('删除')).toBeVisible()
  for (const width of [390, 441, 760, 900, 901, 1141, 1280]) {
    await page.setViewportSize({ width, height: 844 })
    for (const name of ['切换文书', '上一篇', '下一篇', '提交', '删除']) {
      await expect(command(name)).toBeInViewport({ ratio: 1 })
    }
  }
})

test('论证图在窄屏纵向与宽屏横向均排在命题和关系列表之间', async ({ page, workbench }) => {
  for (const width of [390, 760, 761, 1100]) {
    await page.setViewportSize({ width, height: 844 })
    for (const view of ['命题列表', '原文']) {
      await workbench.button(view).click()
      const [basis, graph, ledger] = await Promise.all(
        ['命题终版', '论证图', '关系列表'].map((name) =>
          page
            .getByRole('region', { name, exact: true })
            .evaluate((el) => el.getBoundingClientRect().toJSON()),
        ),
      )
      if (width <= 760) {
        expect(basis.bottom).toBeLessThanOrEqual(graph.top)
        expect(graph.bottom).toBeLessThanOrEqual(ledger.top)
      } else {
        expect(basis.right).toBeLessThanOrEqual(graph.left)
        expect(graph.right).toBeLessThanOrEqual(ledger.left)
      }
    }
  }
})

for (const width of [1100, 390]) {
  test(`${width}px 下添加成员和新建嵌套关系时画布位置和尺寸保持不变`, async ({
    page,
    workbench,
  }) => {
    const { entry, button, command, create } = workbench
    await page.setViewportSize({ width, height: 844 })
    await workbench.begin('P4', 'P5')
    await button('组合').click()
    await create('R1', 'J(P4,P5)')

    const canvas = page.locator('svg[aria-label="论证图画布"]')
    const before = await canvas.boundingBox()
    await command('添加成员').click()
    await entry('P8').click()
    await expect(button('确认修改')).toBeInViewport({ ratio: 1 })
    await expect(button('确认修改')).toBeEnabled()
    expect(await canvas.boundingBox()).toEqual(before)
    await button('取消').click()
    await entry('P2').click({ modifiers: ['Shift'] })
    expect(await canvas.boundingBox()).toEqual(before)
    await button('新建关系').click()
    await expect(button('确认新建')).toBeInViewport({ ratio: 1 })
    expect(await canvas.boundingBox()).toEqual(before)
    await button('匹配').click()
    await expect(button('确认新建')).toBeEnabled()
    expect(await canvas.boundingBox()).toEqual(before)
    await create('R2', 'M(J(P4,P5),P2)')
  })
}

test('常驻工具与专属操作只隔一条竖线，关系编号仅在横幅保留', async ({ page, workbench }) => {
  const { button, entry, create } = workbench
  const tools = page.getByRole('group', { name: '编辑工具' })
  async function expectActions(...actions: string[]) {
    const layout = await tools
      .locator('button, .divider:visible')
      .evaluateAll((elements) => elements.map((el) => el.getAttribute('aria-label') ?? '|'))
    expect(layout.slice(layout.indexOf('撤销'))).toEqual([
      '撤销',
      '重做',
      '|',
      '选择',
      '快速新建',
      '平移',
      ...actions,
    ])
  }
  await expectActions()
  await entry('P4').click()
  await expectActions()
  await entry('P5').click({ modifiers: ['Shift'] })
  await expectActions('|', '新建关系')
  await button('新建关系').click()
  await create('R1', 'S(P4,P5)')
  for (const width of [1100, 390]) {
    await page.setViewportSize({ width, height: 844 })
    await expectActions('|', '修改', '删除', '取消选中')
    await expect(tools).not.toContainText('R1')
    await expect(page.locator('.selection')).toContainText('已选 R1')
    await button('快速新建').click()
    await expectActions('|', '确认选择', '清空选择')
    await button('选择').click()
    await expectActions()
    await entry('R1').click()
  }
})

test('图和列表单选关系均显示选中横幅，可从横幅取消并保留关系工具', async ({ page, workbench }) => {
  const { button, command, part, entry, begin, create } = workbench
  const banner = page.locator('.selection')
  await begin('P4', 'P5')
  await button('组合').click()
  await create('R1', 'J(P4,P5)')
  await page.keyboard.press('Escape')
  for (const target of [part('R1'), entry('R1')]) {
    await target.click()
    await expect(banner.getByRole('status')).toHaveText('已选 R1，按住 Shift 增减选择')
    for (const action of ['修改', '添加成员', '删除']) await expect(command(action)).toBeEnabled()
    await banner.getByRole('button', { name: '取消选中' }).click()
    await expect(banner).toHaveCount(0)
    await expect(part('R1')).not.toHaveClass(/active/)
    await expect(page.locator('.ledger .selected')).toHaveCount(0)
    await expect(command('修改')).toHaveCount(0)
  }
})

test('单击工作区空白取消选中，不沿用上个命题，也不丢弃正在编辑的关系', async ({
  page,
  workbench,
}) => {
  const { button, command, editor, node, entry, source, create } = workbench
  const canvas = page.locator('svg[aria-label="论证图画布"]')
  const corner = { position: { x: 3, y: 3 } }
  for (const area of [canvas, page.locator('.ledger .empty'), page.locator('.basis .entries')]) {
    await entry('P4').click()
    await expect(node('P4')).toHaveClass(/active/)
    await area.click(corner)
    await expect(node('P4')).not.toHaveClass(/active/)
    await expect(button('取消选中')).toHaveCount(0)
  }
  await entry('P5').click()
  await button('原文').click()
  await expect(source('P5')).toHaveClass(/selected/)
  await page.locator('#source').click(corner)
  await source('P4').click()
  await expect(editor).toHaveCount(0)
  await source('P5').click({ modifiers: ['Shift'] })
  await button('新建关系').click()
  await button('组合').click()
  await canvas.click(corner)
  await create('R1', 'J(P4,P5)')
  for (const area of [canvas, page.locator('.ledger .entries'), page.locator('.relation-panels')]) {
    await entry('R1').click()
    await expect(command('修改')).toBeVisible()
    await area.click(corner)
    await expect(command('修改')).toHaveCount(0)
    await expect(node('R1')).not.toHaveClass(/active/)
  }
})

test('框选实时预览相交对象，替换或 Shift 追加后手动建关系', async ({ page, workbench }) => {
  const { button, part, editor, create } = workbench
  const frame = page.locator('rect.marquee')
  const banner = page.locator('.selection')
  const face = async (id: string) => (await part(id).locator('.face').boundingBox())!
  await part('P8').click()
  await button('缩小论证图').click()
  await button('平移').click()
  const canvas = page.locator('svg[aria-label="论证图画布"]')
  await canvas.dragTo(canvas, {
    sourcePosition: { x: 10, y: 10 },
    targetPosition: { x: 40, y: 24 },
  })
  await page.keyboard.press('v')
  const box = await face('P4')
  await page.mouse.move(box.x - 8, box.y - 8)
  await page.mouse.down()
  await page.mouse.move(box.x + 5, box.y + 5)
  await expect(frame).toBeVisible()
  await expect(frame).toHaveCSS('fill-opacity', /^0\.\d*[1-9]/)
  await expect(part('P4')).toHaveClass(/active/)
  await expect(part('P8')).not.toHaveClass(/active/)
  await page.mouse.move(box.x - 1, box.y - 1)
  await expect(part('P4')).not.toHaveClass(/active/)
  await page.mouse.move(box.x + 5, box.y + 5)
  await page.mouse.up()
  await expect(frame).toHaveCount(0)
  await expect(banner).toContainText('已选 P4，')

  const next = await face('P5')
  await page.keyboard.down('Shift')
  await page.mouse.move(next.x + next.width + 8, next.y + next.height + 8)
  await page.mouse.down()
  await page.mouse.move(next.x + next.width - 5, next.y + next.height - 5)
  await page.mouse.up()
  await page.keyboard.up('Shift')
  await expect(banner).toContainText('已选 P4、P5，')
  await expect(editor).toHaveCount(0)
  await button('新建关系').click()
  await expect(editor).toContainText('S(P4,P5)')
  await button('调换方向').click()
  await create('R1', 'S(P5,P4)')
})

test('框选不计经过的连线，选中关系与命题可整体移动且连线跟随', async ({ page, workbench }) => {
  const { part, connect, create } = workbench
  await connect('P4', 'P5')
  await create('R1', 'S(P4,P5)')
  const link = page.locator('[data-link="R1"] .link-hit').first()
  const middle = await link.evaluate((el: SVGPolylineElement) => {
    const p = el.getPointAtLength(el.getTotalLength() / 2).matrixTransform(el.getScreenCTM()!)
    return { x: p.x, y: p.y }
  })
  await page.mouse.move(middle.x - 9, middle.y - 9)
  await page.mouse.down()
  await page.mouse.move(middle.x + 5, middle.y + 5)
  await expect(page.locator('rect.marquee')).toBeVisible()
  await page.mouse.up()
  await expect(page.locator('[data-ref].active')).toHaveCount(0)

  const bounds = async (id: string) =>
    (await part(id).locator('.face, circle.hit').first().boundingBox())!
  const relation = await bounds('R1')
  await page.mouse.move(relation.x - 5, relation.y - 5)
  await page.mouse.down()
  await page.mouse.move(relation.x + relation.width / 2, relation.y + relation.height / 2)
  await page.mouse.up()
  await expect(part('R1')).toHaveClass(/active/)
  await part('P6').click({ modifiers: ['Shift'] })
  const before = await bounds('P6')
  const other = await bounds('P4')
  const points = await link.getAttribute('points')
  const x = Math.round(before.x + before.width / 2)
  const y = Math.round(before.y + before.height / 2)
  await page.mouse.move(x, y)
  await page.mouse.down()
  await expect(page.locator('[data-ref].active')).toHaveCount(2)
  await page.mouse.move(x + 16, y + 12, { steps: 5 })
  await page.mouse.up()
  const after = await bounds('P6')
  const moved = await bounds('R1')
  expect(after.x - before.x).toBeCloseTo(16, 0)
  expect(after.y - before.y).toBeCloseTo(12, 0)
  expect(after.x - moved.x).toBeCloseTo(before.x - relation.x, 1)
  expect(after.y - moved.y).toBeCloseTo(before.y - relation.y, 1)
  expect(await bounds('P4')).toEqual(other)
  await expect(link).not.toHaveAttribute('points', points!)
  await expect(page.locator('[data-ref].active')).toHaveCount(2)
  await part('P6').click()
  await expect(part('R1')).not.toHaveClass(/active/)
  await expect(part('P6')).toHaveClass(/active/)
})

test('空格和右键临时平移，松开恢复原工具且保留快速新建参数', async ({ page, workbench }) => {
  const { part, button, editor } = workbench
  const canvas = page.locator('svg[aria-label="论证图画布"]')
  const position = async (id: string) => (await part(id).locator('.face').boundingBox())!
  await part('P4').hover()
  await page.getByRole('combobox', { name: '切换论证图' }).focus()
  await page.keyboard.down('Space')
  await expect(canvas).not.toHaveCSS('cursor', 'grab')
  await expect(button('平移')).toHaveAttribute('aria-pressed', 'false')
  await page.keyboard.up('Space')
  await page.keyboard.press('Escape')
  await part('P4').click()
  for (const tool of ['选择', '快速新建']) {
    await button(tool).click()
    for (const mouse of ['left', 'right'] as const) {
      const before = await position('P4')
      const other = await position('P5')
      const x = Math.round(before.x + before.width / 2)
      const y = Math.round(before.y + before.height / 2)
      await page.mouse.move(x, y)
      if (mouse === 'left') await page.keyboard.down('Space')
      else await page.mouse.down({ button: mouse })
      await expect(button('平移')).toHaveAttribute('aria-pressed', 'true')
      await expect(button(tool)).toHaveAttribute('aria-pressed', 'false')
      await expect(canvas).toHaveCSS('cursor', 'grab')
      await expect(part('P4')).toHaveCSS('cursor', 'grab')
      if (mouse === 'left') await page.mouse.down()
      await page.mouse.move(x + 10, y - 7, { steps: 4 })
      await expect(canvas).toHaveCSS('cursor', 'grabbing')
      await expect(part('P4')).toHaveCSS('cursor', 'grabbing')
      await page.mouse.up({ button: mouse })
      if (mouse === 'left') {
        await expect(button('平移')).toHaveAttribute('aria-pressed', 'true')
        await expect(canvas).toHaveCSS('cursor', 'grab')
        await page.keyboard.up('Space')
      }
      await expect(button('平移')).toHaveAttribute('aria-pressed', 'false')
      await expect(button(tool)).toHaveAttribute('aria-pressed', 'true')
      await expect(canvas).not.toHaveCSS('cursor', /^grab/)
      await expect(part('P4')).not.toHaveCSS('cursor', /^grab/)
      await expect(page.locator('.selection')).toContainText('已选 P4，')
      const after = await position('P4')
      expect((await position('P5')).x - other.x).toBeCloseTo(10, 0)
      expect(after.x - before.x).toBeCloseTo(10, 0)
      expect(after.y - before.y).toBeCloseTo(-7, 0)
    }
  }
  await part('P5').click()
  await button('确认选择').click()
  await expect(editor).toContainText('S(P4,P5)')
})

test('悬停查看原文，拖动未选节点改选、H 平移、连接点连线，保留无关节点位置', async ({
  page,
  workbench,
}) => {
  const { button, editor, node, entry, connect, create } = workbench
  await entry('P4').click()
  await expect(node('P4')).toHaveClass(/active/)
  await node('P4').hover()
  await expect(page.locator('.graph-preview')).toContainText('本案中，原、被告之间系劳务合同关系')

  const position = (id: string) => node(id).getAttribute('transform')
  const before = await position('P1')
  const other = await position('P4')
  await node('P1').hover()
  const box = (await node('P1').boundingBox())!
  await page.mouse.down()
  await page.mouse.move(box.x - 10, box.y, { steps: 5 })
  await page.mouse.up()
  const moved = await position('P1')
  expect(moved).not.toBe(before)
  expect(await position('P4')).toBe(other)
  const canvas = page.locator('svg[aria-label="论证图画布"]')
  const screenX = async (id: string) => (await node(id).boundingBox())!.x
  await expect(node('P4')).not.toHaveClass(/active/)
  await expect(node('P1')).toHaveClass(/active/)
  await page.keyboard.press('h')
  await expect(button('平移')).toHaveAttribute('aria-pressed', 'true')
  await expect(canvas).toHaveCSS('cursor', 'grab')
  await expect(workbench.part('P4')).toHaveCSS('cursor', 'grab')
  const x = await screenX('P4')
  await canvas.dragTo(canvas, {
    sourcePosition: { x: 12, y: 12 },
    targetPosition: { x: 32, y: 22 },
  })
  expect((await screenX('P4')) - x).toBeCloseTo(20, 0)
  await expect(node('P1')).toHaveClass(/active/)
  await button('选择').click()
  expect(await position('P4')).toBe(other)
  await expect(editor).toHaveCount(0)
  await expect(button('撤销')).toBeDisabled()

  await connect('P4', 'P5')
  await button('组合').click()
  await create('R1', 'J(P4,P5)')
  expect(await position('P1')).toBe(moved)
  await button('恢复自动布局').click()
  await expect(node('P1')).not.toHaveAttribute('transform', moved!)
  await expect(node('P1')).toBeInViewport()
  await expect(entry('R1')).toContainText('J(P4,P5)')
})

test('反对关系可查看但没有连接点，也不能作为拖线目标', async ({ page, workbench }) => {
  const { part, entry, editor, connect, create, button } = workbench
  await connect('P4', 'P5')
  await expect(button('匹配')).toHaveCount(0)
  await create('R1', 'S(P4,P5)')
  await connect('R1', 'P6')
  await expect(button('支持')).toHaveCount(0)
  await create('R2', 'A(P6,S(P4,P5))')
  await part('R2').hover()
  await expect(part('R2').locator('[data-port]')).toHaveCount(0)
  await expect(page.locator('.graph-preview b')).toHaveText('R2')

  await workbench.dragOverInvalidTarget('P7', 'R2')
  await expect(part('R1')).toHaveClass(/candidate/)
  await page.mouse.up()
  await expect(part('R2')).toHaveCSS('opacity', '1')
  await expect(page.locator('[data-ref].candidate')).toHaveCount(0)
  await expect(editor).toHaveCount(0)
  await expect(page.locator('.selection')).toContainText('已选 R2')
  await part('R2').click()
  await expect(entry('R2')).toContainText('A(P6,S(P4,P5))')
})

test('拖线到空白时仅灰显不可选终点，合框分别排除同址命题，Esc 可取消', async ({
  page,
  workbench,
}) => {
  const { button, editor, part, connect, create } = workbench
  await connect('P2', 'P13')
  await button('同一').click()
  await create('R1', 'I(P2,P13)')
  await connect('P2', 'P3')
  await create('R2', 'S(P2,P3)')

  const canvas = page.locator('svg[aria-label="论证图画布"]')
  const link = canvas.locator('[data-link]').first()
  const candidates = canvas.locator('[data-ref].candidate')
  const face = part('P13').locator('.face')
  const normal = await face.evaluate((el) => getComputedStyle(el).fill)
  async function start() {
    await part('P3').hover()
    await part('P3').locator('[data-port]').hover()
    await page.mouse.down()
    const box = (await canvas.boundingBox())!
    await page.mouse.move(box.x + 12, box.y + 12)
    await expect(part('P3').locator('.role')).toHaveText('起点')
    await expect(canvas.locator('line[marker-end]')).toBeVisible()
  }
  await start()
  await expect(canvas.locator('.target')).toHaveCount(0)
  await expect(candidates).toHaveCount(12)
  await expect(part('P3')).not.toHaveClass(/candidate/)
  await expect(part('P2')).not.toHaveClass(/candidate/)
  await expect(part('P2')).toHaveCSS('opacity', /^0\./)
  await expect(link).toHaveCSS('opacity', /^0\./)
  await expect(part('R2')).toHaveClass(/candidate/)
  await expect(part('P13')).toHaveClass(/candidate/)
  await expect(part('P13')).toHaveCSS('opacity', '1')
  await expect(face).toHaveCSS('fill', normal)
  await page.keyboard.press('Escape')
  await expect(candidates).toHaveCount(0)
  await expect(canvas.locator('.role')).toHaveCount(0)
  await expect(link).toHaveCSS('opacity', '1')
  await expect(part('P2')).toHaveCSS('opacity', '1')
  await expect(face).toHaveCSS('fill', normal)
  await page.mouse.up()
  await expect(editor).toHaveCount(0)

  await start()
  const box = (await part('P13').boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await expect(part('P13').locator('.role')).toHaveText('终点')
  await expect(face).not.toHaveCSS('fill', normal)
  await expect(part('P4')).toHaveClass(/candidate/)
  await expect(part('P13').locator('[data-port]')).toHaveCSS('opacity', '0')
  await page.mouse.up()
  await expect(editor.locator('header strong')).toHaveText('S(P3,P13)')
  await expect(link).toHaveCSS('opacity', '1')
})

test('同一合框按原文命题悬停、点选和双向连线，新建浮窗允许改选命题', async ({
  page,
  workbench,
}) => {
  const { button, editor, entry, node, part, connect, create } = workbench
  await connect('P2', 'P13')
  await button('同一').click()
  await create('R1', 'I(P2,P13)')
  await expect(node('R1')).toHaveAttribute('data-refs', /P2 P13/)
  const canvas = page.locator('svg[aria-label="论证图画布"]')
  const corner = { position: { x: 3, y: 3 } }
  async function expectPorts(opacity: '0' | '1') {
    for (const id of ['P2', 'P13']) {
      await expect(part(id).locator('[data-port]')).toHaveCSS('opacity', opacity)
    }
  }
  await canvas.click(corner)
  await expectPorts('0')
  await part('P2').hover()
  await expectPorts('1')
  await part('P2').click()
  await canvas.hover(corner)
  await expectPorts('1')
  await page.keyboard.press('Escape')
  await expectPorts('0')
  await part('P13').click()
  await canvas.click(corner)
  await expectPorts('0')
  await part('P2').press('Tab')
  await expect(part('P13')).toBeFocused()
  await expectPorts('1')
  await page.keyboard.press('Tab')
  await expectPorts('0')
  await connect('P2', 'P3')
  await expect(editor.locator('header strong')).toHaveText('S(P2,P3)')
  await button('取消').click()
  async function dragToMember(id: string) {
    await part(id).hover()
    await expect(page.locator('.graph-preview b')).toHaveText(id)
    await connect('P3', id)
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(editor.locator('header strong')).toHaveText(`S(P3,${id})`)
    await expect(editor).not.toContainText('同框')
    await expect(editor.getByRole('button', { name: /^选用 / })).toHaveCount(0)
  }
  await dragToMember('P2')
  await button('取消').click()
  await dragToMember('P13')
  await button('参数 2').click()
  await part('P2').click()
  await create('R2', 'S(P3,P2)')
  await expect(entry('R2')).toContainText('S(P3,P2)')

  await connect('P13', 'P3')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await create('R3', 'S(P13,P3)')
  await part('P2').click()
  await expect(part('P2')).toHaveClass(/active/)
  await expect(part('P13')).not.toHaveClass(/active/)
  await part('P6').click({ modifiers: ['Shift'] })
  await expect(editor).toHaveCount(0)
  await button('新建关系').click()
  await expect(editor.locator('header strong')).toHaveText('S(P2,P6)')
  await button('参数 1').click()
  await part('P13').click()
  await expect(editor.locator('header strong')).toHaveText('S(P13,P6)')
  await button('取消').click()
  await expect(entry('R4')).toHaveCount(0)
})

test.describe('触屏', () => {
  test.use({ hasTouch: true })

  test('同一合框取消选中后仍可直接发现各命题的连接点', async ({ page, workbench }) => {
    const { button, part, connect, create } = workbench
    await connect('P2', 'P13')
    await button('同一').tap()
    await create('R1', 'I(P2,P13)')
    await page.locator('svg[aria-label="论证图画布"]').tap({ position: { x: 3, y: 3 } })
    for (const id of ['P2', 'P13']) {
      await expect(part(id).locator('[data-port]')).toHaveCSS('opacity', '1')
    }
  })
})

test('组合与匹配共用 ⊕ 时，在新建浮窗内明确选择要引用的关系', async ({ page, workbench }) => {
  const { button, editor, entry, connect, create } = workbench
  await connect('P4', 'P5')
  await button('组合').click()
  await create('R1', 'J(P4,P5)')
  await workbench.begin('R1', 'P2')
  await button('匹配').click()
  await create('R2', 'M(J(P4,P5),P2)')

  await connect('P6', 'R1')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(editor.locator('header strong')).toHaveText('S(…,P6)')
  await button('取消').click()
  await connect('R1', 'P6')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(editor.locator('header strong')).toHaveText('S(…,P6)')
  await expect(button('确认新建')).toBeDisabled()
  await button('选用 R1').click()
  await expect(editor.locator('header strong')).toHaveText('S(J(P4,P5),P6)')
  await button('选用 R2').click()
  await create('R3', 'S(M(J(P4,P5),P2),P6)')
  await expect(entry('R3')).toContainText('S(R2,P6)')
  await connect('R1', 'P6')
  await expect(editor.locator('header strong')).toHaveText('S(J(P4,P5),P6)')
  await expect(button('选用 R2')).toHaveCount(0)
})

test('点选、拖线和更换参数时排除同址关系，窄屏继续标注', async ({ page, workbench }) => {
  const { button, editor, node, entry, source, create, command, deletion, part } = workbench
  await entry('P4').click()
  await button('原文').click()
  await source('P5').click({ modifiers: ['Shift'] })
  await button('新建关系').click()
  await button('组合').click()
  await expect(button('确认新建')).toBeEnabled()
  await page.keyboard.press('Enter')
  await expect(node('R1')).toBeVisible()
  await workbench.dragOverInvalidTarget('P5', 'P4')
  await page.mouse.up()
  await expect(part('P4')).toHaveCSS('opacity', '1')
  await expect(page.locator('[data-ref].candidate')).toHaveCount(0)
  await expect(editor).toHaveCount(0)
  await expect(page.locator('.selection')).toContainText('已选 R1')
  await node('P5').click()
  await node('P4').click()
  await expect(editor).toHaveCount(0)
  await expect(node('P4')).toHaveClass(/active/)
  await node('P6').click({ modifiers: ['Shift'] })
  await button('新建关系').click()
  await button('反对').click()
  await button('调换方向').click()
  await button('参数 1').click()
  await source('P5').click()
  await expect(editor.locator('header strong')).toHaveText('A(P6,P4)')
  await expect(editor.locator('.problem')).toHaveCount(0)
  await button('同一').click()
  await editor.getByRole('button', { name: '添加成员' }).click()
  await source('P5').click()
  await expect(editor).toContainText('I(P6,P4,P5)')
  await button('移除参数 1').click()
  await expect(editor).toContainText('I(…,P4,P5)')
  await expect(button('移除参数 1')).toHaveCount(0)
  await expect(editor.locator('.problem')).toHaveCount(0)
  await expect(button('确认新建')).toBeDisabled()
  await button('取消').click()
  await entry('R1').click()
  await expect(entry('R1')).toContainText('J(P4,P5)')

  await page.setViewportSize({ width: 390, height: 844 })
  await node('P2').click({ modifiers: ['Shift'] })
  await button('新建关系').click()
  await expect(button('确认新建')).toBeInViewport()
  await button('匹配').click()
  await create('R2', 'M(J(P4,P5),P2)')
  await expect(command('修改')).toBeInViewport()
  await button('删除 R1').click()
  await expect(deletion).toBeInViewport()
  await expect(button('确认删除')).toBeInViewport({ ratio: 1 })
  await button('取消').click()
  await expect(entry('R2')).toContainText('M(R1,P2)')
})

test('行内直删不切换选中关系，删除影响合法组合时先复核，整步撤销', async ({ page, workbench }) => {
  const { button, entry, deletion, create, ledger } = workbench
  for (const [id, item] of [
    ['R1', 'P4'],
    ['R2', 'P5'],
    ['R3', 'P8'],
  ] as const) {
    await workbench.begin(item, 'P2')
    await button('匹配').click()
    await create(id, `M(${item},P2)`)
  }
  await button('删除 R1').click()
  await expect(entry('R1')).toHaveCount(0)
  await expect(deletion).toHaveCount(0)
  await expect(ledger.locator('.selected .entry')).toHaveAttribute('data-id', 'R3')
  await button('撤销').click()
  await workbench.begin('R1', 'R2', 'R3')
  await create('R4', 'J(M(P4,P2),M(P5,P2),M(P8,P2))')

  await button('删除 R1').click()
  await expect(deletion).toContainText('保留，请复核')
  await expect(deletion).toContainText('R4')
  await expect(deletion).not.toContainText('连带删除')
  await page.keyboard.press('Escape')
  await expect(deletion).toHaveCount(0)
  await expect(entry('R4')).toContainText('J(R1,R2,R3)')
  await entry('R1').click()
  await page.keyboard.press('Delete')
  await deletion.getByRole('button', { name: '确认删除' }).click()
  await expect(entry('R1')).toHaveCount(0)
  await expect(entry('R4')).toContainText('J(R2,R3)')
  await button('撤销').click()
  await expect(entry('R1')).toBeVisible()
  await expect(entry('R4')).toContainText('J(R1,R2,R3)')
  await entry('R4').click()
  await page.keyboard.press('Delete')
  await expect(entry('R4')).toHaveCount(0)
})

test('嵌套组合、匹配、支持和反对，复核增员与删除影响，保存、提交和撤回', async ({
  page,
  workbench,
}) => {
  test.setTimeout(60_000)
  const { button, editor, ledger, command, deletion, node, entry, source, connect, create } =
    workbench
  const status = page.locator('.commands .status')
  const rows = ledger.locator('article')
  await connect('P4', 'P5')
  await button('组合').click()
  await create('R1', 'J(P4,P5)')
  await workbench.begin('R1', 'P2')
  await button('匹配').click()
  await create('R2', 'M(J(P4,P5),P2)')
  await expect(node('R1')).toHaveAttribute('data-refs', /R2/)
  const tip = page.getByRole('tooltip')
  await entry('R1').hover()
  await expect(tip).toHaveText('P4 和 P5 共同成立，缺一不可')
  await expect(entry('R1')).not.toHaveAttribute('title')
  await expect(rows.nth(1)).toHaveClass(/selected/)
  await ledger.locator('h2').hover()
  await expect(tip).toHaveCount(0)
  await expect(ledger).not.toContainText('共同匹配')
  await entry('R1').focus()
  await page.keyboard.press('Tab')
  await page.keyboard.press('Tab')
  await expect(entry('R2')).toBeFocused()
  await expect(tip).toHaveText('P4 和 P5 共同匹配 P2')
  for (const id of ['R1', 'R2']) {
    const line = page.locator(`[data-link="${id}"] .link-hit`).first()
    const point = await line.evaluate((el: SVGPolylineElement) => {
      const { x, y } = el
        .getPointAtLength(el.getTotalLength() / 2)
        .matrixTransform(el.getScreenCTM()!)
      return { x, y }
    })
    await page.mouse.move(point.x, point.y)
    await expect(page.locator('.graph-preview b')).toHaveText(id)
    await page.mouse.click(point.x, point.y)
    await expect(ledger.locator('.selected .entry')).toHaveAttribute('data-id', 'R2')
  }
  await node('P6').click({ modifiers: ['Shift'] })
  await button('新建关系').click()
  await create('R3', 'S(M(J(P4,P5),P2),P6)')
  await expect(entry('P6')).toContainText('结论')
  await expect(entry('P4')).toContainText('前提')
  await button('原文').click()
  await source('P11').click({ modifiers: ['Shift'] })
  await button('新建关系').click()
  await expect(button('参数 2')).toContainText('R3')
  await create('R4', 'A(P11,S(M(J(P4,P5),P2),P6))')
  await expect(entry('R4')).toContainText('A(P11,R3)')
  const graph = (await page.locator('svg[aria-label="论证图画布"]').boundingBox())!
  await expect(ledger).toBeInViewport({ ratio: 1 })
  expect((await ledger.boundingBox())!.x).toBeGreaterThanOrEqual(graph.x + graph.width)
  await expect(rows.getByRole('button', { name: /^删除 R/ })).toHaveCount(4)
  await expect(ledger.getByRole('button')).toHaveCount(8)
  await page.keyboard.press('Escape')
  await expect(command('修改')).toHaveCount(0)

  await node('P13').click()
  await expect(source('P13')).toHaveClass(/selected/)
  await node('R3').click()
  await expect(rows.nth(2)).toHaveClass(/selected/)
  await expect(entry('R3')).toContainText('S(M(J(P4,P5),P2),P6)')
  await command('修改').click()
  await button('参数 1').click()
  await entry('R1').click()
  await expect(editor).toContainText('S(J(P4,P5),P6)')
  await button('参数 1').click()
  await node('R1').click()
  const choices = page.getByRole('group', { name: '选择关系' })
  await expect(choices).toBeVisible()
  await choices.getByRole('button', { name: /R2/ }).click()
  await expect(editor).toContainText('S(M(J(P4,P5),P2),P6)')
  await page.keyboard.press('Escape')

  await entry('R1').click()
  await command('添加成员').click()
  await source('P1').click()
  await expect(editor.locator('header strong')).toHaveText('J(P4,P5,…)')
  await expect(editor.locator('.problem')).toHaveCount(0)
  await expect(page.locator('svg [data-preview]')).toHaveCount(0)
  await expect(page.locator('[data-link="R1"]')).toHaveCount(2)
  await expect(button('确认修改')).toBeDisabled()
  await source('P8').click()
  await expect(editor).toContainText('保留，请复核')
  await expect(editor).toContainText('A(P11,S(M(J(P4,P5,P8),P2),P6))')
  await expect(page.locator('[data-link="R1"][data-preview]')).toHaveCount(3)
  await expect(node('R1')).toHaveAttribute('data-refs', /R2/)
  await expect(entry('R1')).toContainText('J(P4,P5)')
  await button('确认修改').click()
  await expect(rows).toHaveCount(4)
  await command('删除').click()
  await expect(deletion).toContainText('直接删除')
  await expect(deletion).toContainText('连带删除')
  await expect(deletion).toContainText('R4')
  await expect(editor).toHaveCount(0)
  await deletion.getByRole('button', { name: '取消' }).click()
  await expect(rows).toHaveCount(4)
  await command('删除').click()
  await button('确认删除').click()
  await expect(rows).toHaveCount(0)
  await button('撤销').click()
  await expect(rows).toHaveCount(4)

  await source('P6').click()
  await source('P7').click({ modifiers: ['Shift'] })
  await button('新建关系').click()
  await expect(button('提交')).toBeDisabled()
  await expect(editor).not.toContainText('不随草稿保存')
  await button('保存').click()
  await expect(status).toContainText('本次草稿不含 R5 未确认的改动')
  await expect(node('R5')).toHaveAttribute('data-preview', /.*/)
  await expect(status).toContainText('已保存')
  await expect(editor).toBeVisible()
  await button('取消').click()
  await page.reload()
  await expect(rows).toHaveCount(4)
  await expect(entry('R1')).toContainText('J(P4,P5,P8)')
  await expect(editor).toHaveCount(0)
  await button('提交').click()
  await button('确认提交').click()
  await expect(status).toHaveText('已提交')
  await expect(button('新建关系')).toHaveCount(0)
  await entry('R1').click()
  await expect(command('删除')).toHaveCount(0)
  await expect(button('删除 R1')).toHaveCount(0)
  await node('P4').click()
  await node('P5').click()
  await expect(editor).toHaveCount(0)
  await button('撤回提交').click()
  await button('确认撤回').click()
  await expect(button('快速新建')).toBeEnabled()
  await entry('R1').click()
  await button('删除').click()
  await button('确认删除').click()
  await button('提交').click()
  await expect(page.getByRole('dialog')).toContainText('本次结果不含关系')
  await button('确认提交').click()
  await expect(status).toHaveText('已提交')
})
