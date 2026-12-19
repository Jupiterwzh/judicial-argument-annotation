import { randomUUID } from 'node:crypto'
import { expect, test as base, type Page } from '@playwright/test'
import type { RelationCopy } from '../src/core/relations'

function controls(page: Page) {
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const editor = page.getByRole('region', { name: '关系编辑' })
  const ledger = page.locator('.ledger')
  const node = (id: string) => page.locator(`[data-node][data-refs~="${id}"]`)
  const entry = (id: string) => page.locator(`.entry[data-id="${id}"]`)
  const source = (id: string) => page.locator(`#source [data-id="${id}"]`)
  async function connect(from: string, to: string) {
    await node(from).hover()
    await node(from).locator('[data-port]').dragTo(node(to))
  }
  async function create(id: string, formula: string) {
    await expect(editor).toContainText(formula)
    await expect(button('确认新建')).toBeInViewport({ ratio: 1 })
    await button('确认新建').click()
    await expect(editor).toHaveCount(0)
    await expect(node(id)).toBeVisible()
  }
  return { button, editor, ledger, node, entry, source, connect, create }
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

test('原文、列表和图中点选对象，定位同址冲突，窄屏继续标注', async ({ page, workbench }) => {
  const { button, editor, node, entry, source, create } = workbench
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
})

test('嵌套组合、匹配、支持和反对，复核增员与删除影响，保存、提交和撤回', async ({ page, workbench }) => {
  test.setTimeout(60_000)
  const { button, editor, ledger, node, entry, source, connect, create } = workbench
  const status = page.locator('.commands .status')
  const rows = ledger.locator('article')
  await connect('P4', 'P5')
  await button('组合').click()
  await create('R1', 'J(P4,P5)')
  await button('用组合匹配').click()
  await entry('P2').click()
  await create('R2', 'M(J(P4,P5),P2)')
  await expect(node('R1')).toHaveAttribute('data-refs', /R2/)
  await button('用匹配支持').click()
  await node('P6').click()
  await create('R3', 'S(M(J(P4,P5),P2),P6)')
  await expect(entry('P6')).toContainText('结论')
  await expect(entry('P4')).toContainText('前提')
  await button('反对这条支持').click()
  await expect(button('参数 2')).toContainText('R3')
  await button('原文').click()
  await source('P11').click()
  await create('R4', 'A(P11,S(M(J(P4,P5),P2),P6))')
  await expect(entry('R4')).toContainText('A(P11,R3)')
  await button('展开关系列表').click()
  await expect(button('收起关系列表')).toHaveAttribute('aria-expanded', 'true')
  await button('收起关系列表').click()
  await expect(button('展开关系列表')).toHaveAttribute('aria-expanded', 'false')

  await node('P13').click()
  await expect(source('P13')).toHaveClass(/selected/)
  await node('R3').click()
  await expect(rows.nth(2)).toHaveClass(/selected/)
  await expect(ledger).toContainText('S(M(J(P4,P5),P2),P6)')
  await button('修改').click()
  await button('参数 1').click()
  await entry('R1').click()
  await expect(editor).toContainText('S(J(P4,P5),P6)')
  await button('参数 1').click()
  await node('R1').click()
  const dialog = page.getByRole('dialog', { name: '选择对象' })
  await dialog.getByRole('button', { name: /R2/ }).click()
  await expect(editor).toContainText('S(M(J(P4,P5),P2),P6)')
  await page.keyboard.press('Escape')

  await entry('R1').click()
  await button('添加成员').click()
  await source('P1').click()
  await expect(editor).toContainText('R2 第 1 个参数')
  await expect(button('确认修改')).toBeDisabled()
  await button('参数 3').click()
  await source('P8').click()
  await expect(editor).toContainText('保留，请复核')
  await expect(editor).toContainText('A(P11,S(M(J(P4,P5,P8),P2),P6))')
  await button('确认修改').click()
  await expect(rows).toHaveCount(4)
  await button('删除').click()
  await expect(editor).toContainText('连带删除')
  await expect(editor).toContainText('R4')
  await button('确认删除').click()
  await expect(rows).toHaveCount(0)
  await button('撤销').click()
  await expect(rows).toHaveCount(4)

  await button('新建关系').click()
  await expect(button('提交')).toBeDisabled()
  await expect(editor).toContainText('不随草稿保存')
  await button('保存').click()
  await expect(status).toHaveText('已保存')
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
