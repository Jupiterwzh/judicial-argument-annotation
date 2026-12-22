import { randomUUID } from 'node:crypto'
import { expect, test as base, type Page } from '@playwright/test'
import type { DocumentCopy, Summary } from '../src/core'
import type { RelationCopy } from '../src/core/relations'

// 只接受空白演示文书。清理使用测试实际写入的版本，避免覆盖并发编辑。
const test = base.extend<{ sample: DocumentCopy[] }>({
  sample: async ({ request, context }, use) => {
    const summaries: Summary[] = await (await request.get('/api/documents')).json()
    const sample: DocumentCopy[] = await Promise.all(
      summaries.map(async (entry) => (await request.get('/api/documents/' + entry.id)).json()),
    )
    expect(sample.map((d) => d.title)).toEqual([
      expect.stringContaining('余某与徐某'),
      expect.stringContaining('陈某与林某'),
      expect.stringContaining('青禾公司与云川公司'),
    ])
    for (const doc of sample) {
      expect(doc.submitted).toBe(false)
      expect(doc.items).toHaveLength(0)
    }
    const written = new Map<string, DocumentCopy>()
    await context.route('**/api/documents/*/*', async (route) => {
      const url = new URL(route.request().url())
      const id = url.pathname.split('/').at(-2)!
      const original = sample.find((doc) => doc.id === id)
      if (
        !original ||
        route.request().postDataJSON().version > (written.get(id) ?? original).version
      ) {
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
        const original = sample.find((doc) => doc.id === id)!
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

async function locateText(page: Page, text: string, last = false) {
  return page.locator('#source').evaluate(
    (source, { text, last }) => {
      const span = [...source.querySelectorAll('span')]
        .filter((el) => el.textContent?.includes(text))
        .at(last ? -1 : 0)!
      const node = span.firstChild!
      const content = span.textContent!
      const start = last ? content.lastIndexOf(text) : content.indexOf(text)
      const range = document.createRange()
      range.setStart(node, start)
      range.setEnd(node, start + text.length)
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

async function draw(page: Page, text: string, last = false) {
  const coordinates = await locateText(page, text, last)
  await page.mouse.move(coordinates.x1, coordinates.y1)
  await page.mouse.down()
  await page.mouse.move(coordinates.x2, coordinates.y2, { steps: 10 })
  await page.mouse.up()
}

async function dragEdge(page: Page, edge: 'start' | 'end', text: string) {
  const { x1, y1, x2, y2 } = await locateText(page, text)
  const handle = page.locator(`[data-edge="${edge}"]`)
  await handle.hover()
  await page.mouse.down()
  await page.mouse.move(edge === 'start' ? x1 : x2, edge === 'start' ? y1 : y2, { steps: 12 })
}

async function resize(page: Page, edge: 'start' | 'end', text: string) {
  await dragEdge(page, edge, text)
  await page.mouse.up()
}

const button = (page: Page, name: string | RegExp) =>
  page.getByRole('button', { name, exact: typeof name === 'string' })

async function save(page: Page) {
  const response = page.waitForResponse((r) => r.url().endsWith('/draft'))
  await button(page, '保存').click()
  return (await response).status()
}

test('两页帮助只讲工作台操作，桌面和窄屏均可读至末尾并关闭', async ({ page, sample, request }) => {
  const copy: RelationCopy = await (await request.get('/api/relations/relation-01')).json()
  await page.goto('/')
  for (const stage of ['命题标注', '关系标注']) {
    await page.getByRole('link', { name: stage }).click()
    await expect(button(page, '切换文书')).toBeVisible()
    const help = page.getByRole('dialog', { name: new RegExp(stage) })
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 760 })
      await button(page, '帮助').click()
      await expect(help).toBeInViewport({ ratio: 1 })
      await expect(help).toContainText('Ctrl+S')
      await expect(help).toContainText(stage === '命题标注' ? '标签速览' : '快速新建')
      await expect(help).toContainText('提交')
      if (width === 1440) {
        const text = await help.innerText()
        for (const rule of [...sample[0].labels, ...copy.types]) {
          expect(text).not.toContain(rule.description)
        }
        expect(text).not.toContain(copy.title)
        expect(text).not.toContain('SM-C')
      }
      const content = help.locator('.modal-content')
      expect(await content.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
      const end = content.locator('p').last()
      await end.scrollIntoViewIfNeeded()
      await expect(end).toBeInViewport({ ratio: 1 })
      if (width === 1440) await page.keyboard.press('Escape')
      else await help.getByRole('button', { name: '关闭' }).click()
      await expect(help).toBeHidden()
    }
  }
})

test('速览支持悬停、点击和键盘，选中后正常标注', async ({ page, sample }) => {
  await page.goto('/')
  await expect(page.locator('h1')).toHaveText(sample[0].title)
  const tip = page.getByRole('tooltip')
  const labels = sample[0].labels
  const options = page.locator('.choices button')
  const roots = labels.filter((label) => !label.parent)
  const child = button(page, 'GM-L 法律条文')
  await expect(options).toHaveCount(roots.length)
  await expect(child).toHaveCount(0)
  await button(page, '标签速览').focus()
  await page.keyboard.press('Tab')
  await expect(tip).toContainText(labels.find((label) => !label.parent)!.description)
  await page.keyboard.press('Escape')
  for (const entry of roots) {
    const choice = button(page, entry.code + ' ' + entry.name)
    await choice.hover()
    await expect(tip).toContainText(entry.description)
    await expect(tip).toBeInViewport({ ratio: 1 })
    await expect(child).toHaveCount(0)
  }
  await button(page, /一般规范判断/).click()
  await expect(child).toBeVisible()
  await button(page, /个别规范判断/).click()
  await expect(child).toHaveCount(0)
  await button(page, /一般规范判断/).click()
  await child.click()
  await page.mouse.move(10, 100)
  await expect(tip).toContainText('司法解释')
  await page.keyboard.press('Escape')
  await expect(tip).toHaveCount(0)
  await expect(page.locator('article')).toHaveCount(0)
  await expect(button(page, '撤销')).toBeDisabled()
  await draw(page, '依法成立的合同，自成立时生效。')
  await expect(child).toHaveCount(0)
  await button(page, /一般规范判断/).click()
  await child.hover()
  await expect(tip).toContainText('司法解释')
  await child.click()
  await expect(tip).toHaveCount(0)
  await expect(page.locator('article')).toContainText('GM-L')
  const color = await child.evaluate((el) => getComputedStyle(el).getPropertyValue('--tag'))
  for (const selector of ['article', '#source [data-id]']) {
    expect(
      await page.locator(selector).evaluate((el) => getComputedStyle(el).getPropertyValue('--tag')),
    ).toBe(color)
  }
  expect(await save(page)).toBe(200)
})

test('动态加载新增标签树，前端按配置处理三级路径、配色和编号', async ({ page, sample }) => {
  const root = {
    code: 'T',
    name: '新增类型',
    description: '测试用新类型',
    terminal: false,
    parent: null,
    proposition: true,
    individual: true,
    normative: false,
  }
  const child = { ...root, code: 'T2', name: '子级', parent: 'T' }
  const leaf = {
    ...child,
    code: 'T3',
    name: '末级',
    parent: 'T2',
    terminal: true,
    description: '测试用末级说明',
  }
  const extra = {
    ...root,
    code: 'NT',
    name: '附注',
    terminal: true,
    proposition: false,
    individual: null,
    normative: null,
  }
  await page.route('**/api/documents/' + sample[0].id, (route) =>
    route.fulfill({ json: { ...sample[0], labels: [leaf, child, root, extra] } }),
  )
  await page.goto('/')
  await expect(page.locator('h1')).toHaveText(sample[0].title)
  const third = button(page, 'T3 末级')
  await button(page, 'T 新增类型').click()
  await expect(third).toHaveCount(0)
  await button(page, 'T2 子级').click()
  await expect(third).toBeVisible()
  await button(page, '清除标签').click()
  await expect(button(page, 'T2 子级')).toHaveCount(0)
  await expect(third).toHaveCount(0)
  await draw(page, '依法成立的合同，自成立时生效。')
  await button(page, 'T 新增类型').click()
  await button(page, 'T2 子级').click()
  await expect(page.locator('article')).toContainText('请补全标签')
  await third.hover()
  await expect(page.getByRole('tooltip')).toContainText(leaf.description)
  await third.click()
  await expect(page.locator('.validation')).toHaveText('满足提交条件')
  const mark = page.locator('#source [data-id]')
  await expect(mark).toHaveAttribute('data-number', 'P1')
  const color = () => mark.evaluate((el) => getComputedStyle(el).getPropertyValue('--tag'))
  const first = await color()
  await button(page, 'NT 附注').click()
  await expect(mark).toHaveAttribute('data-number', 'NT')
  expect(await color()).not.toBe(first)
  await expect(third).toHaveCount(0)
})

test('提交问题仅提示一次，进出方向相反，连续触发和减少动态效果时仍可定位', async ({
  page,
  sample,
}) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.goto('/')
  await expect(page.locator('h1')).toHaveText(sample[0].title)
  const submit = button(page, '提交')
  const toast = page.locator('.toast')
  await submit.click()
  await expect(toast).toContainText('至少一条命题')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.locator('.validation')).toBeFocused()
  const [entering, resting, leaving] = await toast.evaluate((element) => {
    const animations = element.getAnimations()
    return [0, 500, 2900].map((time) => {
      for (const animation of animations) {
        animation.pause()
        animation.currentTime = time
      }
      return {
        top: element.getBoundingClientRect().top,
        opacity: Number(getComputedStyle(element).opacity),
      }
    })
  })
  for (const frame of [entering, leaving]) {
    expect(frame.top).toBeLessThan(resting.top)
    expect(frame.opacity).toBeLessThan(resting.opacity)
  }
  await submit.click()
  await expect(page.getByRole('alert')).toHaveCount(1)
  await expect(toast).toHaveCSS('opacity', '1')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const text = '依法成立的合同，自成立时生效。'
  await draw(page, text)
  await page.keyboard.press('Escape')
  await submit.click()
  await expect(toast).toHaveText('请补全标签再提交')
  await expect(toast).toHaveCSS('animation-name', 'none')
  expect(
    await page
      .locator('[data-id].selected')
      .evaluateAll((nodes) => nodes.flatMap((node) => node.getAnimations()).length),
  ).toBe(0)
  await expect(page.locator('#source .selected')).toHaveText(text)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.locator('article')).toContainText('请补全标签')
})

test('提交定位后原文和列表同步闪烁，同一命题可重新触发，手动选择不闪烁', async ({
  page,
  sample,
}) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.goto('/')
  await button(page, '切换文书').click()
  await page.getByRole('option', { name: sample[2].title }).click()
  await expect(page.locator('h1')).toHaveText(sample[2].title)
  const text = '本案的争议焦点是各批次的实际交付数量、货物质量及相应价款。'
  await draw(page, text)
  const selected = page.locator('[data-id].selected')
  const count = () => selected.evaluateAll((nodes) => nodes.map((el) => el.getAnimations().length))
  expect(await count()).toEqual([0, 0])
  await page.keyboard.press('Escape')
  await page.locator('.paper-scroll').evaluate((el) => {
    el.scrollTop = el.scrollHeight
  })
  await expect(page.locator('#source [data-id]')).not.toBeInViewport()
  for (let attempt = 0; attempt < 2; attempt++) {
    await button(page, '提交').click()
    await expect(page.locator('.toast')).toHaveText('请补全标签再提交')
    await expect(page.locator('#source .selected')).toBeInViewport()
    await expect(page.locator('article.selected')).toBeInViewport()
    expect(await count()).toEqual([1, 1])
    for (const node of await selected.all()) {
      const changed = await node.evaluate((el) => {
        const [animation] = el.getAnimations()
        if (animation.playState !== 'running') return false
        animation.pause()
        animation.currentTime = 0
        const color = getComputedStyle(el).backgroundColor
        const top = el.getBoundingClientRect().top
        animation.currentTime = Number(animation.effect!.getTiming().duration) / 2
        return (
          color !== getComputedStyle(el).backgroundColor && top === el.getBoundingClientRect().top
        )
      })
      expect(changed).toBe(true)
    }
  }
  await page.locator('article .entry').click()
  expect(await count()).toEqual([0, 0])
})

test('提交遇到服务端校验问题可从提示定位并修改后提交', async ({ page, sample }) => {
  await page.goto('/')
  await expect(page.locator('h1')).toHaveText(sample[0].title)
  const text = '依法成立的合同，自成立时生效。'
  await draw(page, text)
  await button(page, /个别事实判断/).click()
  await page.keyboard.press('Escape')
  const message = '请核对片段的标签'
  await page.route(
    '**/api/documents/*/submit',
    (route) => {
      const itemId = route.request().postDataJSON().items[0].id
      return route.fulfill({ status: 422, json: { message, issues: [{ itemId, message }] } })
    },
    { times: 1 },
  )
  await button(page, '提交').click()
  await button(page, '确认提交').click()
  await expect(page.locator('.toast')).toHaveText(message)
  await expect(page.getByRole('alert')).toHaveCount(1)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.locator('#source .selected')).toHaveText(text)
  await expect(page.locator('article')).toContainText(message)
  await button(page, /一般规范判断/).click()
  await button(page, /法律条文/).click()
  await button(page, '提交').click()
  await expect(page.locator('.toast')).toHaveCount(0)
  await button(page, '确认提交').click()
  await expect(page.locator('.validation')).toHaveText('已提交')
})

test('鼠标划选、标签补全、刷新恢复、提交后只读及撤回重交', async ({ page, sample }) => {
  await page.goto('/')
  await expect(page.locator('h1')).toHaveText(sample[0].title)
  const sentence = '依法成立的合同，自成立时生效。'
  await draw(page, sentence)
  const item = page.locator('article[data-id]')
  await expect(item).toContainText(sentence)
  await button(page, /一般规范判断/).click()
  await expect(button(page, /待补全\s*1/)).toBeVisible()
  expect(await save(page)).toBe(200)
  await page.reload()
  await expect(button(page, /待补全\s*1/)).toBeVisible()
  await button(page, '提交').click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.locator('.toast')).toHaveText('请补全标签再提交')
  await expect(page.locator('#source .selected')).toHaveText(sentence)
  await button(page, /法律条文/).click()
  await expect(item).toContainText('GM-L')
  await draw(page, '原告已依约提供劳务，')
  await button(page, /个别事实判断/).click()
  await expect(item.last()).toContainText('SF')
  await expect(page.getByText('满足提交条件')).toBeVisible()
  if (process.env.WORKBENCH_SCREENSHOT)
    await page.screenshot({ path: process.env.WORKBENCH_SCREENSHOT })
  for (let attempt = 0; attempt < 2; attempt++) {
    await button(page, '提交').click()
    await button(page, '确认提交').click()
    await expect(page.locator('.validation')).toHaveText('已提交')
    await expect(button(page, '拆分')).toBeDisabled()
    await draw(page, '本院不予支持。')
    await expect(item).toHaveCount(2)
    await button(page, '撤回提交').click()
    await button(page, '确认撤回').click()
    await expect(button(page, '提交')).toBeEnabled()
  }
})

test('窄屏两页的文书导航与提交位置一致，下拉列表可键盘切换或取消', async ({ page, sample }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/')
  const trigger = button(page, '切换文书')
  const list = page.getByRole('listbox')
  const positions = []
  for (const stage of ['命题标注', '关系标注']) {
    await page.getByRole('link', { name: stage }).click()
    await expect(trigger).toBeInViewport({ ratio: 1 })
    const submit = button(page, '提交')
    await expect(submit).toBeInViewport({ ratio: 1 })
    positions.push([await trigger.boundingBox(), await submit.boundingBox()])
    await trigger.click()
    await expect(trigger).toHaveAttribute('aria-expanded', 'true')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(list).toBeInViewport({ ratio: 1 })
    await expect(list.getByRole('option', { selected: true })).toContainText(sample[0].title)
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Escape')
    await expect(trigger).toHaveAttribute('aria-expanded', 'false')
    await expect(trigger).toBeFocused()
    await trigger.click()
    await page.locator('.mast').click({ position: { x: 2, y: 2 } })
    await expect(list).toBeHidden()
    await trigger.click()
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    await expect(button(page, '上一篇')).toBeEnabled()
    await expect(list).toBeHidden()
  }
  expect(positions[1]).toEqual(positions[0])
})

test('切换长文、首尾互定位、切换后还原位置和标签', async ({ page, sample }) => {
  const open = async (i: number) => {
    await button(page, /切换文书/).click()
    await page.getByRole('option', { name: sample[i].title }).click()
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
  await page.reload()
  await expect(page.locator('h1')).toHaveText(sample[2].title)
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

test('未改动不写入，持续编辑满 30 秒保存，期间修改留待下轮并可刷新恢复', async ({
  page,
  sample,
}) => {
  await page.clock.install()
  let writes = 0
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route('**/api/documents/*/draft', async (route) => {
    if (++writes === 1) await gate
    await route.fallback()
  })
  await page.goto('/')
  await expect(page.locator('h1')).toHaveText(sample[0].title)
  await page.clock.fastForward(31_000)
  expect(writes).toBe(0)
  const status = page.locator('.commands .status')
  await draw(page, '依法成立的合同，自成立时生效。')
  await page.clock.fastForward(20_000)
  await button(page, /一般规范判断/).click()
  expect(writes).toBe(0)
  await page.clock.fastForward(10_000)
  try {
    await expect(status).toHaveText('自动保存中')
    await expect(button(page, '保存')).toBeDisabled()
    await expect(button(page, '提交')).toBeDisabled()
    await expect(button(page, '下一篇')).toBeDisabled()
    await button(page, /法律条文/).click()
    await expect(page.locator('article')).toContainText('GM-L')
    await page.clock.fastForward(31_000)
    expect(writes).toBe(1)
  } finally {
    release()
  }
  await expect(status).toHaveText('未保存')
  await expect(page.locator('#source .selected')).toHaveCount(1)
  await page.clock.fastForward(31_000)
  await expect(status).toHaveText('已自动保存')
  await expect(button(page, '撤销')).toBeEnabled()
  await page.clock.fastForward(31_000)
  expect(writes).toBe(2)
  await page.reload()
  await expect(page.locator('article')).toContainText('GM-L')
})

test('调整裁判理由时自动保存遇到冲突，停止重试并支持显式重载', async ({ page, sample }) => {
  await page.clock.install()
  let writes = 0
  await page.route('**/api/documents/*/draft', (route) => {
    writes++
    return route.fulfill({ status: 409, json: { message: '版本已变化' } })
  })
  await page.goto('/')
  await expect(page.locator('h1')).toHaveText(sample[0].title)
  await draw(page, '原告已依约提供劳务，')
  await button(page, '调整裁判理由范围').click()
  await page.clock.fastForward(31_000)
  await expect(page.locator('.commands .status')).toHaveText('自动保存失败')
  await expect(page.locator('article')).toContainText('原告已依约提供劳务，')
  await page.clock.fastForward(61_000)
  expect(writes).toBe(1)
  await button(page, '加载最新版本').click()
  await button(page, '确认加载').click()
  await expect(button(page, '调整裁判理由范围')).toBeEnabled()
  await expect(page.locator('article')).toHaveCount(0)
})

test('无需预选即可连续在原文拆分，支持撤销和两处删除入口', async ({ page, sample }) => {
  await page.goto('/')
  await expect(page.locator('h1')).toHaveText(sample[0].title)
  for (const name of ['选择', '撤销', '重做', '拆分', '删除']) {
    await expect(button(page, name)).toHaveText('')
    await expect(button(page, name).locator('svg')).toBeVisible()
  }
  await expect(button(page, '删除')).toBeDisabled()
  await expect(button(page, '拆分')).toBeEnabled()
  await expect(button(page, '划选新命题')).toHaveCount(0)
  await expect(page.locator('[aria-label="拆分"] + .divider + [aria-label="删除"]')).toBeVisible()
  await expect(button(page, '检查')).toHaveCount(0)
  await expect(page.getByText('至少需要一个命题')).toBeVisible()
  await draw(page, '当事人应当按照约定全面履行自己的义务。')
  await button(page, /一般规范判断/).click()
  await button(page, /法律条文/).click()
  const item = page.locator('article[data-id]')
  await expect(item).toContainText('GM-L')
  await expect(button(page, '合并')).toHaveCount(0)
  await expect(button(page, '删除')).toBeEnabled()
  await page.keyboard.press('Escape')
  await expect(button(page, '删除')).toBeDisabled()
  await button(page, '拆分').click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  const outside = await locateText(page, '依法成立')
  await page.mouse.move(outside.x1, outside.y1)
  await expect(page.locator('#source span:hover')).toHaveCSS('cursor', 'not-allowed')
  for (const part of ['按照', '全面履行']) {
    const { x2, y2 } = await locateText(page, part)
    await page.mouse.move(x2, y2)
    await expect(page.locator('[data-split-at]')).toBeVisible()
    await expect(page.locator('#source span:hover')).toHaveCSS('cursor', /scissors\.svg/)
    await page.mouse.click(x2, y2)
  }
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.locator('#source [data-id]')).toHaveText([
    '当事人应当按照',
    '约定全面履行',
    '自己的义务。',
  ])
  await expect(item.filter({ hasText: 'GM-L' })).toHaveCount(3)
  await page.keyboard.press('Escape')
  await expect(button(page, '选择')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('#source')).toHaveCSS('cursor', 'text')
  await expect(page.locator('#source [data-id]').first()).toHaveCSS('cursor', 'pointer')
  await expect(page.locator('[data-edge="end"]')).toHaveCSS('cursor', 'ew-resize')
  await button(page, '撤销').click()
  await expect(page.locator('#source [data-id]')).toHaveText([
    '当事人应当按照',
    '约定全面履行自己的义务。',
  ])
  await button(page, '删除 P2').click()
  await expect(item).toHaveCount(1)
  await button(page, '撤销').click()
  await expect(item).toHaveCount(2)
  await button(page, '重做').click()
  await expect(item).toHaveCount(1)
  await button(page, '调整裁判理由范围').click()
  const mark = page.locator('#source [data-id]')
  const box = page.locator('.range-box').first()
  await expect(mark).toHaveText('当事人应当按照')
  await expect(mark).toHaveAttribute('data-number', 'P1')
  await expect(box).toHaveCSS('box-shadow', /rgb\(8, 111, 105\)/)
  await dragEdge(page, 'end', '当事人应当')
  await expect(box).toHaveCSS('box-shadow', /rgb\(179, 55, 48\)/)
  await expect(mark).toHaveText('当事人应当按照')
  await expect(mark.locator('.inside')).toHaveCSS('-webkit-text-stroke-width', '0.304px')
  await expect(mark.locator('.outside')).toHaveCSS('-webkit-text-stroke-width', '0px')
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await expect(box).toHaveCSS('box-shadow', /rgb\(8, 111, 105\)/)
  await dragEdge(page, 'end', '依法成立的合同，自成立时生效。')
  await expect(box).toHaveCSS('box-shadow', /rgb\(179, 55, 48\)/)
  await page.mouse.up()
  await expect(page.locator('.toast')).toContainText('「当事人应当按照」')
  await expect(box).toHaveCSS('box-shadow', /rgb\(8, 111, 105\)/)
  await expect(item).toHaveCount(1)
  await button(page, '取消').click()
  await item.locator('.entry').click()
  await button(page, '删除').click()
  await expect(item).toHaveCount(0)
  await expect(button(page, '删除')).toBeDisabled()
})

test('裁判理由两端拖过已有命题时松手即提示，保留上一次合法预览', async ({ page, sample }) => {
  await page.goto('/')
  await expect(page.locator('h1')).toHaveText(sample[0].title)
  const text = '当事人应当按照约定全面履行自己的义务。'
  await draw(page, text)
  const original = await page.locator('#source').textContent()
  await button(page, '调整裁判理由范围').click()
  const preview = () =>
    page
      .locator('#source .inside')
      .evaluateAll((parts) => parts.map((el) => el.textContent).join(''))
  const box = page.locator('.range-box').first()
  await resize(page, 'start', '自成立时生效。')
  await resize(page, 'end', '对方可以请求其支付。')
  const valid = await preview()
  expect(valid).toMatch(/^自成立时生效。.*对方可以请求其支付。$/)
  await expect(page.locator('.toast')).toHaveCount(0)
  for (const [edge, part] of [
    ['start', '约定全面'],
    ['end', '当事人应当'],
    ['start', '对方可以请求其支付。'],
  ] as const) {
    await dragEdge(page, edge, part)
    await expect(box).toHaveCSS('box-shadow', /rgb\(179, 55, 48\)/)
    await page.mouse.up()
    await expect(page.locator('.toast')).toContainText('「' + text + '」')
    await expect(box).toHaveCSS('box-shadow', /rgb\(8, 111, 105\)/)
    expect(await preview()).toBe(valid)
    await expect(page.locator('#source [data-id]')).toHaveText(text)
  }
  await button(page, '还原').click()
  expect(await preview()).toBe(original)
  await resize(page, 'start', '自成立时生效。')
  const latest = await preview()
  await resize(page, 'end', '当事人应当')
  await button(page, '应用范围').click()
  await expect(page.locator('#source')).toHaveText(latest)
  await button(page, '撤销').click()
  await expect(page.locator('#source')).toHaveText(original!)
})

test('全文可划选和定位，越界与重叠实时变红且不改动命题', async ({ page, sample }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.goto('/')
  await expect(page.locator('h1')).toHaveText(sample[0].title)
  await expect(page.locator('.section-title')).toHaveCount(0)
  const full = page.getByRole('checkbox', { name: '显示全文' })
  await full.check()
  const toast = page.locator('.toast')
  const marked = page.locator('#source [data-id]')
  const pulses = () =>
    page
      .locator('#source .inside')
      .evaluateAll((nodes) => nodes.flatMap((el) => el.getAnimations()).length)
  await draw(page, '本院认为，')
  await expect(toast).toHaveText('请在裁判理由范围内划选')
  expect(await pulses()).toBe(1)
  const outside = await locateText(page, '本院认为，')
  const inside = await locateText(page, '依法成立的合同，')
  await page.mouse.move(outside.x1, outside.y1)
  await page.mouse.down()
  await page.mouse.move(inside.x2, inside.y2, { steps: 8 })
  const rejected = page.locator('#source.rejected')
  await expect(rejected).toHaveCount(1)
  expect(
    await rejected.evaluate(
      (el) => getComputedStyle(el.firstElementChild!, '::selection').backgroundColor,
    ),
  ).toBe('rgb(255, 198, 194)')
  await page.mouse.up()
  await expect(toast).toHaveText('请在裁判理由范围内划选')
  await expect(marked).toHaveCount(0)
  expect(await pulses()).toBe(1)
  const first = '依法成立的合同，自成立时生效。'
  await draw(page, first)
  await expect(marked).toHaveText(first)
  expect(await pulses()).toBe(0)
  await button(page, /一般规范判断/).click()
  await button(page, /法律条文/).click()
  await page.locator('article .entry').click()
  await expect(full).toBeChecked()
  await expect(marked).toHaveCSS('-webkit-text-stroke-width', '0.304px')
  await expect(page.locator('#source .outside').first()).toHaveCSS(
    '-webkit-text-stroke-width',
    '0px',
  )
  const decoration = () =>
    marked.evaluate((el) => {
      const style = getComputedStyle(el)
      return [style.outline, style.boxShadow, style.border]
    })
  const initial = await decoration()
  await draw(page, '本院认为，')
  await expect(marked).toHaveClass(/selected/)
  expect(await pulses()).toBe(2)
  await marked.evaluate((el) => {
    el.getAnimations()[0].currentTime = 310
  })
  expect(await decoration()).toEqual(initial)
  await expect.poll(pulses).toBe(0)
  await dragEdge(page, 'start', '本院认为，')
  await expect(page.locator('.surface.invalid .ghost').first()).toBeVisible()
  await page.mouse.up()
  await expect(marked).toHaveText(first)
  const overlap = await locateText(page, '成立的合同')
  await page.mouse.move(overlap.x1, overlap.y1)
  await page.mouse.down()
  await page.mouse.move(overlap.x2, overlap.y2, { steps: 8 })
  await expect(rejected).toHaveCount(1)
  await page.mouse.up()
  await expect(toast).toHaveText('命题重叠')
  expect(await pulses()).toBe(0)
  await expect(marked).toHaveText(first)
  await resize(page, 'end', '当事人应当按照')
  await expect(marked).toHaveText(first + '当事人应当按照')
  expect(await save(page)).toBe(200)
  await page.reload()
  await expect(marked).toHaveText(first + '当事人应当按照')
})

test('裁判理由在视口外时提示方向，不强制滚动或切换视图', async ({ page, sample }) => {
  const doc = sample[0]
  const prefix = '案情摘要。\n'.repeat(40)
  const text = prefix + '裁判理由。' + '\n附录内容。'.repeat(40)
  await page.route('**/api/documents/' + doc.id, (route) =>
    route.fulfill({
      json: { ...doc, text, range: { start: prefix.length, end: prefix.length + 5 } },
    }),
  )
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  const full = page.getByRole('checkbox', { name: '显示全文' })
  await full.check()
  for (const [part, hint] of [
    ['案情摘要', '下方'],
    ['附录内容', '上方'],
  ]) {
    await draw(page, part, hint === '上方')
    await expect(page.locator('.range-direction')).toContainText(hint)
    await expect(full).toBeChecked()
    const inside = page.locator('#source .inside')
    await expect(inside).not.toBeInViewport()
    expect(await inside.evaluate((el) => el.getAnimations().length)).toBe(0)
  }
  await full.uncheck()
  await expect(page.locator('.range-direction')).toHaveCount(0)
})

test('全文只灰显范围外文字，拖动实时更新边界，支持还原并保持显示偏好', async ({ page, sample }) => {
  await page.goto('/')
  const full = page.getByRole('checkbox', { name: '显示全文' })
  const source = page.locator('#source')
  const inside = source.locator('.inside')
  const { range, text } = sample[0]
  const original = Array.from(text).slice(range.start, range.end).join('')
  await expect(full).not.toBeChecked()
  await expect(source).toHaveText(original)
  const ink = await source.evaluate((el) => getComputedStyle(el).color)
  await full.check()
  await expect(source).toHaveText(text)
  await expect(page.locator('.range-box')).toHaveCount(0)
  await expect(inside).toHaveCSS('color', ink)
  await expect(inside).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  await expect(source.locator('span:not(.inside)').first()).not.toHaveCSS('color', ink)
  await button(page, '调整裁判理由范围').click()
  await expect(full).toBeDisabled()
  const start = page.locator('[data-edge=start]')
  const { x1, y1 } = await locateText(page, '自成立时生效。')
  await start.hover()
  await page.mouse.down()
  await page.mouse.move(x1, y1, { steps: 10 })
  const shortened = original.slice(original.indexOf('自成立时生效。'))
  for (const state of ['拖动中', '松手后']) {
    if (state === '松手后') await page.mouse.up()
    await expect(inside).toHaveText(shortened)
    await expect(inside).toHaveCSS('-webkit-text-stroke-width', '0.304px')
    await expect(source.locator('.outside').first()).toHaveCSS('-webkit-text-stroke-width', '0px')
    await expect(inside).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
    await expect(inside).toHaveCSS('border-top-width', '0px')
    await expect(page.locator('.ghost, .surface.invalid')).toHaveCount(0)
    await expect(page.locator('.range-box').first()).toHaveCSS('box-shadow', /rgb\(8, 111, 105\)/)
    await expect(page.locator('[data-edge]')).toHaveCount(2)
    expect(Math.abs((await start.boundingBox())!.x - x1)).toBeLessThan(5)
  }
  await button(page, '还原').click()
  await expect(inside).toHaveText(original)
  await expect(full).toBeDisabled()
  await button(page, '取消').click()
  await expect(full).toBeChecked()
  await expect(full).toBeEnabled()
  await button(page, '调整裁判理由范围').click()
  await resize(page, 'start', '自成立时生效。')
  await button(page, '应用范围').click()
  await expect(full).toBeChecked()
  await full.uncheck()
  await expect(source).toHaveText(shortened)
})

test('基于现有裁判理由调整单端，取消、确认、撤销和长文首尾定位', async ({ page, sample }) => {
  await page.goto('/')
  await expect(page.locator('h1')).toHaveText(sample[0].title)
  const original = Array.from(sample[0].text)
    .slice(sample[0].range.start, sample[0].range.end)
    .join('')
  const inside = page.locator('#source .inside')
  const adjust = button(page, '调整裁判理由范围')
  await adjust.click()
  await expect(inside).toHaveText(original)
  await draw(page, '自成立时生效。')
  await expect(inside).toHaveText(original)
  await resize(page, 'start', '本院认为，')
  await expect(inside).toHaveText('本院认为，' + original)
  await button(page, '取消').click()
  await expect(inside).toHaveText(original)
  await adjust.click()
  await resize(page, 'end', '综上所述，')
  await expect(inside).toHaveText(original + '综上所述，')
  await button(page, '应用范围').click()
  await expect(inside).toHaveText(original + '综上所述，')
  await button(page, '撤销').click()
  await expect(inside).toHaveText(original)
  await button(page, '切换文书').click()
  await page.getByRole('option', { name: sample[2].title }).click()
  await expect(page.locator('h1')).toHaveText(sample[2].title)
  await adjust.click()
  await button(page, '定位终点').click()
  await expect(page.locator('[data-edge=end]')).toBeInViewport()
  await button(page, '定位起点').click()
  await expect(page.locator('[data-edge=start]')).toBeInViewport()
})

test('缩短和扩展起点时编号跟随预览，松手前不改草稿，取消后恢复', async ({ page, sample }) => {
  await page.goto('/')
  await button(page, '切换文书').click()
  await page.getByRole('option', { name: sample[1].title }).click()
  await expect(page.locator('h1')).toHaveText(sample[1].title)
  const original = '议焦点是林某是否'
  await draw(page, original)
  const source = page.locator('#source')
  const mark = source.locator('[data-number=P1]')
  const entry = page.locator('article .entry')
  const body = await source.textContent()
  async function preview(text: string, expectedBody = body) {
    await expect(mark).toHaveCount(1)
    await expect(mark).toHaveText(text)
    expect(await source.textContent()).toBe(expectedBody)
    await expect(entry).toContainText(original)
    const left = await mark.evaluate((el) => el.getClientRects()[0].left)
    const frame = await page.locator('.ghost').first().boundingBox()
    expect(Math.abs(frame!.x - left)).toBeLessThan(1)
  }
  const { x1, y1 } = await locateText(page, '点是林某是否')
  await dragEdge(page, 'start', '点是林某是否')
  await preview('点是林某是否')
  await page.mouse.move(x1 + 1, y1)
  await preview('点是林某是否')
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await expect(mark).toHaveText(original)
  await page.getByRole('checkbox', { name: '显示全文' }).check()
  await dragEdge(page, 'start', '本案争')
  await preview('本案争' + original, sample[1].text)
  await page.mouse.up()
  await expect(entry).toContainText('本案争' + original)
  await button(page, '撤销').click()
  await expect(mark).toHaveText(original)
})

test('拖动两端跨行调整，重叠保护且撤销保留标签', async ({ page, sample }) => {
  await page.goto('/')
  await expect(page.locator('h1')).toHaveText(sample[0].title)
  const primary = '当事人应当按照约定全面履行自己的义务。'
  const prefix = '依法成立的合同，自成立时生效。'
  const extension = '当事人一方未支付价款、报酬、租金、利息，或者不履行其他金钱债务的，'
  const neighbor = '对方可以请求其支付。'
  await draw(page, primary)
  await button(page, /一般规范判断/).click()
  await button(page, /法律条文/).click()
  await draw(page, neighbor)
  const entries = page.locator('article .entry')
  await entries.first().click()
  await expect(button(page, '选择')).toHaveAttribute('aria-pressed', 'true')
  await resize(page, 'start', prefix)
  const active = page.locator('#source .selected')
  await expect(active).toHaveText(prefix + primary)
  await resize(page, 'end', extension)
  await expect(active).toHaveText(prefix + primary + extension)
  expect(await active.evaluate((el) => el.getClientRects().length)).toBeGreaterThan(1)
  const suffix = '或者不履行其他金钱债务的，'
  const { x1, y1 } = await locateText(page, suffix)
  await dragEdge(page, 'start', suffix)
  await expect(active).toHaveText(suffix)
  await expect(active).toHaveAttribute('data-number', 'P1')
  await page.mouse.move(x1 + 1, y1)
  await expect(active).toHaveText(suffix)
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await expect(active).toHaveText(prefix + primary + extension)
  for (const edge of ['start', 'end']) {
    expect(
      await active.evaluate((el, which) => {
        const rects = [...el.getClientRects()]
        const line = which === 'start' ? rects[0] : rects.at(-1)!
        const x = which === 'start' ? line.left : line.right
        return [line.top + 2, line.top + line.height / 2, line.bottom - 2].every(
          (y) => document.elementFromPoint(x, y)?.getAttribute('data-edge') === which,
        )
      }, edge),
    ).toBe(true)
  }
  await resize(page, 'end', '对方可以')
  await expect(page.locator('.toast')).toHaveText('命题重叠')
  await expect(active).toHaveText(prefix + primary + extension)
  await button(page, '撤销').click()
  await expect(active).toHaveText(prefix + primary)
  await expect(entries.first()).toContainText('GM-L')
  await button(page, '重做').click()
  await expect(active).toHaveText(prefix + primary + extension)
  await expect(entries.first()).toContainText('GM-L')
  await page.keyboard.press('Escape')
  await expect(button(page, '删除')).toBeDisabled()
  await button(page, /待补全\s*1/).click()
  await expect(active).toHaveText(neighbor)
  await resize(page, 'start', '可以请求')
  await expect(active).toHaveText('可以请求其支付。')
  await expect(page.locator('#source [data-id]').first()).toHaveText(prefix + primary + extension)
})

test('点击原文和列表空白取消选中，点击标签和工具保留选择', async ({ page, sample }) => {
  await page.goto('/')
  await expect(page.locator('h1')).toHaveText(sample[0].title)
  await draw(page, '原告已依约提供劳务，')
  const mark = page.locator('#source [data-id]')
  await button(page, /个别事实判断/).click()
  await button(page, '放大字号').click()
  await expect(mark).toHaveClass(/selected/)
  for (const area of ['.paper', '.entries', '#source span:not([data-id])']) {
    await page
      .locator(area)
      .first()
      .click({ position: { x: 8, y: 7 } })
    await expect(button(page, '删除')).toBeDisabled()
    await expect(page.locator('[data-edge]')).toHaveCount(0)
    await mark.click()
    await expect(mark).toHaveClass(/selected/)
  }
})

test('选择与相邻划选共存，重复或重叠仅显示临时提示', async ({ page, sample }) => {
  await page.goto('/')
  await expect(page.locator('h1')).toHaveText(sample[0].title)
  const first = '依法成立的合同，自成立时生效。'
  const second = '当事人应当按照约定全面履行自己的义务。'
  const marks = page.locator('#source [data-id]')
  const toast = page.locator('.toast[role="alert"]')
  await draw(page, first)
  await draw(page, second)
  await expect(marks).toHaveText([first, second])
  await marks.first().click()
  await expect(page.locator('article .entry').first()).toHaveAttribute('aria-pressed', 'true')
  await draw(page, first)
  await expect(toast).toContainText('重复')
  await draw(page, '自成立时生效')
  await expect(toast).toContainText('重叠')
  await expect(page.getByRole('alert')).toHaveCount(1)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(marks).toHaveText([first, second])
  await expect(toast).toHaveCSS('opacity', '1')
  await expect
    .poll(() => toast.evaluate((el) => Number(getComputedStyle(el).opacity)), { intervals: [100] })
    .toBeLessThan(0.9)
  await expect(page.getByRole('alert')).toHaveCount(0)
  await marks.last().click()
  await expect(page.locator('article .entry').last()).toHaveAttribute('aria-pressed', 'true')
})

test('右下角显示字数，工具提示可聚焦、关闭且不超出窄屏', async ({ page, sample }) => {
  await page.goto('/')
  const { range, text } = sample[0]
  const count = page.locator('.reader > .word-count')
  await expect(count).toHaveText(range.end - range.start + ' 字')
  expect(
    await count.evaluate((node) => {
      const panel = node.parentElement!.getBoundingClientRect()
      const box = node.getBoundingClientRect()
      return panel.right - box.right < 24 && panel.bottom - box.bottom < 12
    }),
  ).toBe(true)
  await expect(page.locator('.reader footer')).toHaveCount(0)
  const full = page.getByRole('checkbox', { name: '显示全文' })
  await full.check()
  await expect(count).toHaveText(Array.from(text).length + ' 字')
  await full.uncheck()

  const tip = page.getByRole('tooltip')
  const remove = button(page, '删除')
  await remove.hover()
  await expect(tip).toContainText('请先选中')
  await expect(tip).toContainText('Delete')
  await expect(remove).toHaveCSS('cursor', 'not-allowed')
  await expect(page.locator('.commands [title], .zoom [title]')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(tip).toHaveCount(0)
  await page.mouse.move(10, 10)

  await button(page, '选择').focus()
  await page.keyboard.press('Tab')
  await expect(button(page, '拆分')).toBeFocused()
  await expect(tip).toContainText('分隔线')
  await page.keyboard.press('Enter')
  await expect(tip).toHaveCount(0)
  await button(page, '选择').hover()
  await expect(tip).toContainText('拖动划选')
  await page.keyboard.press('Escape')
  await expect(tip).toHaveCount(0)
  await expect(button(page, '拆分')).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.press('Escape')
  await expect(button(page, '选择')).toHaveAttribute('aria-pressed', 'true')

  await page.setViewportSize({ width: 360, height: 720 })
  await expect(count).toBeInViewport({ ratio: 1 })
  await expect(button(page, '调整裁判理由范围')).toBeInViewport({ ratio: 1 })
  for (const label of ['上一篇', '保存', '放大字号']) {
    await button(page, label).hover()
    await expect(tip).toContainText(label)
    await expect(tip).toBeInViewport({ ratio: 1 })
  }
  await page.mouse.move(10, 10)
  await expect(tip).toHaveCount(0)
})
