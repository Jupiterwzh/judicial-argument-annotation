import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'
import type { RelationCopy } from '../src/core/relations'

test('从命题终版创建嵌套关系、复核影响并独立保存、提交和撤回', async ({ page, request }) => {
  test.setTimeout(60_000)
  await page.setViewportSize({ width: 1366, height: 768 })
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

  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const editor = page.getByRole('region', { name: '关系编辑' })
  const arg = (position: number) => editor.getByRole('combobox', { name: '参数 ' + position })
  const ledger = page.locator('.ledger article')
  const node = (id: string) => page.locator(`[data-node="${id}"]`)
  const status = page.locator('.commands .status')
  try {
    await page.goto('/')
    await page.getByRole('link', { name: '关系标注' }).click()
    await expect(page.locator('.basis article')).toHaveCount(13)
    await page.locator('.basis article').nth(3).getByRole('button').click()
    await expect(node('P4')).toHaveClass(/active/)
    await node('P4').dragTo(node('P5'))
    await button('组合').click()
    await expect(editor).toContainText('J(P4,P5)')
    await button('确认新建').click()
    await expect(ledger).toHaveCount(1)
    await node('R1').waitFor()
    await node('P5').dragTo(node('P4'))
    await button('反对').click()
    await button('调换方向').click()
    await expect(editor).toContainText('A(P4,P5)')
    await expect(editor).toContainText('同址冲突')
    await expect(button('确认新建')).toBeDisabled()
    await editor.getByRole('button', { name: 'R1', exact: true }).click()
    await button('取消').click()
    await expect(ledger).toHaveCount(1)
    await button('作为参数').click()
    await button('匹配').click()
    await expect(arg(1)).toHaveValue('R1')
    await arg(2).selectOption('P2')
    await expect(editor).toContainText('M(J(P4,P5),P2)')
    await button('确认新建').click()
    await button('作为参数').click()
    await arg(2).selectOption('P6')
    await button('确认新建').click()
    await expect(ledger.last()).toContainText('S(M(J(P4,P5),P2),P6)')
    await expect(page.locator('.basis article').nth(5)).toContainText('结论')
    await expect(page.locator('.basis article').nth(3)).toContainText('前提')

    await node('R3').waitFor()
    await node('P13').click()
    await expect(page.locator('.basis .selected')).toContainText('P13')
    await page.locator('[data-node][data-refs~="R3"]').click()
    await expect(ledger.last()).toHaveClass(/selected/)

    await ledger.first().getByRole('button').first().click()
    await button('修改').click()
    await button('添加成员').click()
    await arg(3).selectOption('P1')
    await expect(editor).toContainText('R2 第 1 个参数')
    await expect(button('确认修改')).toBeDisabled()
    await arg(3).selectOption('P8')
    await expect(editor).toContainText('保留，请复核')
    await expect(editor).toContainText('S(M(J(P4,P5,P8),P2),P6)')
    await button('确认修改').click()
    await button('删除').click()
    await expect(editor).toContainText('连带删除')
    await expect(editor).toContainText('R3')
    await button('确认删除').click()
    await expect(ledger).toHaveCount(0)
    await button('撤销').click()
    await expect(ledger).toHaveCount(3)

    await button('新建关系').click()
    await expect(button('提交')).toBeDisabled()
    await expect(editor).toContainText('不随草稿保存')
    await button('保存').click()
    await expect(status).toHaveText('已保存')
    await expect(editor).toBeVisible()
    await button('取消').click()
    await page.reload()
    await expect(ledger).toHaveCount(3)
    await expect(ledger.first()).toContainText('J(P4,P5,P8)')
    await expect(editor).toHaveCount(0)
    await page.setViewportSize({ width: 390, height: 844 })
    await button('新建关系').click()
    await expect(button('确认新建')).toBeInViewport()
    await button('取消').click()
    await page.setViewportSize({ width: 1366, height: 768 })
    await button('提交').click()
    await button('确认提交').click()
    await expect(status).toHaveText('已提交')
    await expect(button('新建关系')).toBeDisabled()
    await button('撤回提交').click()
    await button('确认撤回').click()
    await expect(button('新建关系')).toBeEnabled()
    await ledger.first().getByRole('button').first().click()
    await button('删除').click()
    await button('确认删除').click()
    await button('提交').click()
    await expect(page.getByRole('dialog')).toContainText('本次结果不含关系')
    await button('确认提交').click()
    await expect(status).toHaveText('已提交')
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
})
