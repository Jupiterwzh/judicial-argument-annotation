import { randomUUID } from 'node:crypto'
import { expect, test as base, type Page } from '@playwright/test'
import type { RelationCopy } from '../src/core/relations'

function controls(page: Page) {
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const editor = page.getByRole('region', { name: '关系编辑' })
  const ledger = page.locator('.ledger')
  const command = (name: string) => page.locator('.commands').getByRole('button', { name, exact: true })
  const deletion = page.getByRole('dialog', { name: '确认删除关系' })
  const node = (id: string) => page.locator(`[data-node][data-refs~="${id}"]`)
  const part = (id: string) => page.locator(`[data-ref="${id}"]`)
  const entry = (id: string) => page.locator(`.entry[data-id="${id}"]`)
  const source = (id: string) => page.locator(`#source [data-id="${id}"]`)
  async function connect(from: string, to: string) {
    await part(from).hover()
    await part(from).locator('[data-port]').dragTo(part(to))
  }
  async function create(id: string, formula: string) {
    await expect(editor).toContainText(formula)
    await expect(editor).toHaveCSS('position', /^(absolute|fixed)$/)
    await expect(button('确认新建')).toBeEnabled()
    await expect(editor).not.toContainText(/未确认，不随草稿保存|不影响其他关系/)
    await expect(button('确认新建')).toBeInViewport({ ratio: 1 })
    await button('确认新建').click()
    await expect(editor).toHaveCount(0)
    await expect(node(id)).toBeVisible()
  }
  return { button, editor, ledger, command, deletion, node, part, entry, source, connect, create }
}

const test = base.extend<{ workbench: ReturnType<typeof controls> }>({
  workbench: async ({ page, request }, use) => {
    const path = '/api/relations/relation-01'
    const original: RelationCopy = await (await request.get(path)).json()
    expect(original).toMatchObject({ submitted: false, rows: [], nextNumber: 1 })
    expect(original.items).toHaveLength(13)
    let copy = original
    await page.route('**/api/relations/*/{draft,submit,withdraw}', async route => {
      const req = route.request()
      if (!new URL(req.url()).pathname.startsWith(path + '/') || req.postDataJSON().version !== copy.version) {
        return route.abort()
      }
      const response = await route.fetch()
      if (response.ok()) copy = await response.json()
      await route.fulfill({ response })
    })
    try {
      await page.goto('/')
      await page.getByRole('link', { name: '关系标注' }).click()
      await expect(page.locator('.basis .entry')).toHaveCount(13)
      await use(controls(page))
    } finally {
      if (copy.submitted) {
        const result = await request.post(path + '/withdraw', {
          headers: { 'Idempotency-Key': randomUUID() },
          data: { binding: copy.binding, version: copy.version },
        })
        await expect(result).toBeOK()
        copy = await result.json()
      }
      if (copy.version !== original.version) {
        const result = await request.put(path + '/draft', {
          headers: { 'Idempotency-Key': randomUUID() },
          data: { binding: copy.binding, version: copy.version, rows: [], nextNumber: 1 },
        })
        await expect(result).toBeOK()
      }
    }
  },
})

test.use({ viewport: { width: 1366, height: 768 } })

test('论证图操作提示按需展开，点击固定后可用 Esc 关闭', async ({ page, workbench }) => {
  const help = workbench.button('论证图操作提示')
  const tip = page.getByRole('tooltip').filter({ hasText: '论证图操作提示' })
  await expect(help).toBeVisible()
  await expect(page.getByText('拖节点移动')).toBeHidden()
  await help.hover()
  await expect(tip).toContainText('拖动连接点连线')
  await expect(tip).toContainText('拖节点移动')
  await expect(tip).toContainText('拖空白平移')
  const group = page.getByRole('combobox', { name: '切换论证图' })
  await group.hover()
  await expect(tip).toBeHidden()
  await help.click()
  await group.hover()
  await expect(tip).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(tip).toBeHidden()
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
  await button('新建关系').click()
  await expectOverlay()
  await expect(button('确认新建')).toBeDisabled()
  await button('组合').click()
  await entry('P4').click()
  await entry('P5').click()
  await expect(editor).toContainText('J(P4,P5)')
  await button('参数 2').click()
  await expectOverlay()
  await entry('P8').click()
  await expect(editor).toContainText('J(P4,P8)')
  await dragEditor()
  await expectOverlay()
  await button('取消').click()

  await entry('P4').click()
  await entry('P5').click()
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
  await command('用组合匹配').click()
  await expectOverlay()
  await entry('P2').click()
  await create('R2', 'M(J(P4,P5),P2)')
})

for (const width of [1100, 390]) {
  test(`${width}px 下添加成员和新建嵌套关系时画布位置和尺寸保持不变`, async ({ page, workbench }) => {
    const { entry, button, command, create } = workbench
    await page.setViewportSize({ width, height: 844 })
    await entry('P4').click()
    await entry('P5').click()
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
    await command('用组合匹配').click()
    await expect(button('确认新建')).toBeInViewport({ ratio: 1 })
    expect(await canvas.boundingBox()).toEqual(before)
    await entry('P2').click()
    await expect(button('确认新建')).toBeEnabled()
    expect(await canvas.boundingBox()).toEqual(before)
    await create('R2', 'M(J(P4,P5),P2)')
  })
}

test('单击工作区空白取消选中，不沿用上个命题，也不丢弃正在编辑的关系', async ({ page, workbench }) => {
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
  await source('P5').click()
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

test('悬停查看原文，拖动主体移动、空白平移、连接点连线，保留无关节点位置', async ({ page, workbench }) => {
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
  const x = await screenX('P4')
  await canvas.dragTo(canvas, { sourcePosition: { x: 12, y: 12 }, targetPosition: { x: 32, y: 22 } })
  expect(await screenX('P4') - x).toBeCloseTo(20, 0)
  await expect(node('P4')).toHaveClass(/active/)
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

test('同一合框按原文命题悬停、点选和双向连线，新建浮窗允许改选命题', async ({ page, workbench }) => {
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
  await part('P6').press('Enter')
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
  const { button, command, editor, entry, connect, create } = workbench
  await connect('P4', 'P5')
  await button('组合').click()
  await create('R1', 'J(P4,P5)')
  await command('用组合匹配').click()
  await entry('P2').click()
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
})

test('原文、列表和图中点选对象，定位同址冲突，窄屏继续标注', async ({ page, workbench }) => {
  const { button, editor, node, entry, source, create, command, deletion } = workbench
  await entry('P4').click()
  await button('原文').click()
  await source('P5').click()
  await button('组合').click()
  await expect(button('确认新建')).toBeEnabled()
  await page.keyboard.press('Enter')
  await expect(node('R1')).toBeVisible()
  await node('P5').click()
  await node('P4').click()
  await button('反对').click()
  await button('调换方向').click()
  await expect(editor).toContainText('A(P4,P5)')
  await expect(editor).toContainText('同址冲突')
  await expect(button('确认新建')).toBeDisabled()
  await editor.getByRole('button', { name: 'R1', exact: true }).click()
  await button('取消').click()
  await expect(entry('R1')).toContainText('J(P4,P5)')

  await page.setViewportSize({ width: 390, height: 844 })
  await button('新建关系').click()
  await expect(button('确认新建')).toBeInViewport()
  await button('匹配').click()
  await node('P2').click()
  await create('R2', 'M(J(P4,P5),P2)')
  await expect(command('修改')).toBeInViewport()
  await button('删除 R1').click()
  await expect(deletion).toBeInViewport()
  await expect(button('确认删除')).toBeInViewport({ ratio: 1 })
  await button('取消').click()
  await expect(entry('R2')).toContainText('M(R1,P2)')
})

test('行内直删不切换选中关系，删除影响合法组合时先复核，整步撤销', async ({ page, workbench }) => {
  const { button, entry, command, deletion, create, ledger } = workbench
  for (const [id, item] of [['R1', 'P4'], ['R2', 'P5'], ['R3', 'P8']] as const) {
    await entry(item).click()
    await entry('P2').click()
    await button('匹配').click()
    await create(id, `M(${item},P2)`)
  }
  await button('删除 R1').click()
  await expect(entry('R1')).toHaveCount(0)
  await expect(deletion).toHaveCount(0)
  await expect(ledger.locator('.selected .entry')).toHaveAttribute('data-id', 'R3')
  await button('撤销').click()
  await entry('R1').click()
  await command('与其他匹配组合').click()
  await entry('R2').click()
  await button('添加成员').click()
  await entry('R3').click()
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

test('嵌套组合、匹配、支持和反对，复核增员与删除影响，保存、提交和撤回', async ({ page, workbench }) => {
  test.setTimeout(60_000)
  const { button, editor, ledger, command, deletion, node, entry, source, connect, create } = workbench
  const status = page.locator('.commands .status')
  const rows = ledger.locator('article')
  await connect('P4', 'P5')
  await button('组合').click()
  await create('R1', 'J(P4,P5)')
  await command('用组合匹配').click()
  await entry('P2').click()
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
      const { x, y } = el.getPointAtLength(el.getTotalLength() / 2).matrixTransform(el.getScreenCTM()!)
      return { x, y }
    })
    await page.mouse.move(point.x, point.y)
    await expect(page.locator('.graph-preview b')).toHaveText(id)
    await page.mouse.click(point.x, point.y)
    await expect(command('用匹配支持')).toBeVisible()
  }
  await command('用匹配支持').click()
  await node('P6').click()
  await create('R3', 'S(M(J(P4,P5),P2),P6)')
  await expect(entry('P6')).toContainText('结论')
  await expect(entry('P4')).toContainText('前提')
  await command('反对这条支持').click()
  await expect(button('参数 2')).toContainText('R3')
  await button('原文').click()
  await source('P11').click()
  await create('R4', 'A(P11,S(M(J(P4,P5),P2),P6))')
  await expect(entry('R4')).toContainText('A(P11,R3)')
  const graph = (await page.locator('svg[aria-label="论证图画布"]').boundingBox())!
  await expect(ledger).toBeInViewport({ ratio: 1 })
  expect((await ledger.boundingBox())!.x).toBeGreaterThanOrEqual(graph.x + graph.width)
  await expect(rows.getByRole('button', { name: /^删除 R/ })).toHaveCount(4)
  await expect(ledger.getByRole('button')).toHaveCount(8)
  await command('取消选中').click()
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
  await expect(editor).toContainText('R2 第 1 个参数')
  await expect(button('确认修改')).toBeDisabled()
  await button('参数 3').click()
  await source('P8').click()
  await expect(editor).toContainText('保留，请复核')
  await expect(editor).toContainText('A(P11,S(M(J(P4,P5,P8),P2),P6))')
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

  await button('新建关系').click()
  await expect(button('提交')).toBeDisabled()
  await expect(editor).not.toContainText('不随草稿保存')
  await button('保存').click()
  await expect(status).toContainText('本次草稿不含 R5 未确认的改动')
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
  await expect(button('新建关系')).toBeDisabled()
  await entry('R1').click()
  await expect(command('删除')).toHaveCount(0)
  await expect(button('删除 R1')).toHaveCount(0)
  await node('P4').click()
  await node('P5').click()
  await expect(editor).toHaveCount(0)
  await button('撤回提交').click()
  await button('确认撤回').click()
  await expect(button('新建关系')).toBeEnabled()
  await entry('R1').click()
  await button('删除').click()
  await button('确认删除').click()
  await button('提交').click()
  await expect(page.getByRole('dialog')).toContainText('本次结果不含关系')
  await button('确认提交').click()
  await expect(status).toHaveText('已提交')
})
