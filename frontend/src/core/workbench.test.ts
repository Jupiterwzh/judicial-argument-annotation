import { afterEach, expect, it, vi } from 'vitest'
import { useWorkbench } from './index'
import { labelGroups, labelPath } from './annotations'
import type { DocumentCopy, Label } from './index'

function label(
  code: string,
  parent: string | null = null,
  terminal = true,
  proposition = true,
): Label {
  return {
    code,
    name: code,
    description: code,
    parent,
    terminal,
    proposition,
    individual: null,
    normative: null,
  }
}

const copy: DocumentCopy = {
  title: '案件一',
  id: 'one',
  text: '前𠮷乙丙丁后',
  range: { start: 1, end: 5 },
  items: [],
  version: 3,
  binding: 'b1',
  submitted: false,
  canWithdraw: false,
  labels: [
    label('SF'),
    label('GM', null, false),
    label('GM-L', 'GM'),
    label('SM'),
    label('SM-C', 'SM'),
    label('Non', null, true, false),
  ],
}

it('速览与选择标签仅展开当前路径下的子类型', () => {
  const groups = (code: string) =>
    labelGroups(copy.labels, labelPath(copy.labels, code)!).map((group) =>
      group.map((option) => option.code),
    )
  const roots = ['SF', 'GM', 'SM', 'Non']
  expect(groups('')).toEqual([roots])
  expect(groups('GM')).toEqual([roots, ['GM-L']])
  expect(groups('SM-C')).toEqual([roots, ['SM-C']])
  expect(groups('SF')).toEqual([roots])
})

async function setup() {
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json([copy, { ...copy, id: 'two' }]))
    .mockResolvedValueOnce(Response.json(copy))
  vi.stubGlobal('fetch', fetch)
  const notify = vi.fn()
  const w = useWorkbench(notify)
  await w.init()
  return { w, fetch, notify }
}

afterEach(() => vi.unstubAllGlobals())

it('按全文码点划选、重排并保留原文，阻止重叠和越界', async () => {
  const { w, notify } = await setup()
  expect(w.add(1, 1)).toBe(false)
  expect(w.add(0, 1)).toBe(false)
  w.add(3, 5)
  w.add(1, 3)
  expect(w.items.map((i) => [i.text, i.number])).toEqual([
    ['𠮷乙', 1],
    ['丙丁', 2],
  ])
  const [a, b] = w.items
  expect(w.redraw(b.id, 2, 4)).toBe(false)
  expect(notify).toHaveBeenLastCalledWith('命题重叠')
  expect(w.setRange(2, 6)).toBe(false)
  expect(w.range).toEqual(copy.range)
  expect(w.setRange(0, 6)).toBe(true)
  w.setLabel(a.id, 'Non')
  expect(w.items.map((i) => i.number)).toEqual([null, 1])
  expect(w.redraw(a.id, 0, 2)).toBe(true)
  expect(w.items[0]).toMatchObject({ text: '前𠮷', label: 'Non' })
})

it('重复划选逐次通知，不替换保存失败提示或创建新历史记录', async () => {
  const { w, notify, fetch } = await setup()
  w.add(1, 3)
  fetch.mockRejectedValueOnce(new Error('offline'))
  expect(await w.save()).toBe(false)
  const message = w.error
  expect(message).toBeTruthy()
  expect(w.add(1, 3)).toBe(false)
  expect(w.add(1, 3)).toBe(false)
  expect(notify).toHaveBeenCalledTimes(2)
  expect(notify).toHaveBeenLastCalledWith(expect.stringContaining('重复'))
  expect(w.error).toBe(message)
  expect(w.status).toBe('failed')
  w.undo()
  expect(w.items).toHaveLength(0)
})

it('调整边界保留选中条目及标签，失败和原地释放不产生撤销记录', async () => {
  const { w } = await setup()
  w.add(2, 3)
  w.add(4, 5)
  const id = w.items[0].id
  w.select(id)
  w.setLabel(id, 'GM-L')
  expect(w.redraw(id, 1, 3)).toBe(true)
  expect(w.redraw(id, 1, 4)).toBe(true)
  expect(w.redraw(id, 1, 5)).toBe(false)
  expect(w.redraw(id, 1, 4)).toBe(true)
  expect(w.items[0]).toMatchObject({ id, text: '𠮷乙丙', labels: ['GM', 'GM-L'] })
  w.undo()
  expect(w.items[0]).toMatchObject({ id, text: '𠮷乙', labels: ['GM', 'GM-L'] })
  expect(w.selectedId).toBe(id)
  w.redo()
  expect(w.items[0].text).toBe('𠮷乙丙')
})

it('标签问题实时定位，拆分后可撤销重做，删除后不保留选中', async () => {
  const { w } = await setup()
  w.add(1, 5)
  const id = w.items[0].id
  w.setLabel(id, 'GM')
  expect(w.issues).toEqual([{ id, message: '请补全标签' }])
  expect(await w.submit()).toBe(false)
  w.setLabel(id, 'GM-L')
  expect(w.items[0].labels).toEqual(['GM', 'GM-L'])
  w.setLabel(id, 'SM')
  expect(w.items[0].labels).toEqual(['SM'])
  expect(w.issues).toEqual([])
  w.split(id, 2)
  expect(w.items.map((i) => i.label)).toEqual(['SM', 'SM'])
  const second = w.items[1].id
  w.undo()
  expect(w.items).toHaveLength(1)
  w.redo()
  expect(w.items.map((i) => i.label)).toEqual(['SM', 'SM'])
  w.select(second)
  expect(w.remove(second)).toBe(true)
  expect(w.selectedId).toBeNull()
  w.setLabel(id, 'Non')
  expect(w.issues).toEqual([{ message: '至少需要一个命题' }])
  w.remove(id)
  expect(w.items).toHaveLength(0)
})

it('切换文书先保存未完成项，防止并发写入和覆盖旧版本', async () => {
  const { w, fetch } = await setup()
  w.add(1, 3)
  fetch.mockResolvedValueOnce(Response.json({ message: '版本已变化' }, { status: 409 }))
  const attempt = w.open('two')
  expect(w.status).toBe('saving')
  expect(w.itemsReadOnly).toBe(false)
  expect(w.canEditItems).toBe(false)
  expect(w.add(3, 4)).toBe(false)
  expect(await w.save()).toBe(false)
  expect(await attempt).toBe(false)
  expect(w.doc?.id).toBe('one')
  expect(w.conflict && w.dirty).toBe(true)
  expect(w.items[0].text).toBe('𠮷乙')
  fetch.mockResolvedValueOnce(Response.json({ ...copy, version: 4 }))
  await w.reload()
  expect(w.conflict || w.dirty).toBe(false)
  w.add(1, 3)
  fetch
    .mockResolvedValueOnce(Response.json({ ...copy, version: 5 }))
    .mockResolvedValueOnce(Response.json({ ...copy, id: 'two' }))
  expect(await w.open('two')).toBe(true)
  expect(w.doc?.id).toBe('two')
  expect(w.canUndo).toBe(false)
  expect(JSON.parse(String(fetch.mock.calls.at(-2)?.[1]?.body))).toMatchObject({
    version: 4,
    binding: 'b1',
    items: [{ text: '𠮷乙', labels: [] }],
  })
})

it('网络失败重试沿用请求标识，提交后只读，撤回后恢复编辑', async () => {
  const { w, fetch } = await setup()
  w.add(1, 3)
  const id = w.items[0].id
  w.setLabel(id, 'SF')
  const saved = { ...copy, items: [{ id, start: 1, end: 3, labels: ['SF'], text: '𠮷乙' }] }
  fetch
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(
      Response.json({ ...saved, submitted: true, version: 4, canWithdraw: true }),
    )
    .mockResolvedValueOnce(Response.json({ ...saved, version: 5 }))
  expect(await w.submit()).toBe(false)
  expect(w.status).toBe('failed')
  expect(await w.submit()).toBe(true)
  const keys = fetch.mock.calls
    .slice(2)
    .map(([, init]) => new Headers(init?.headers).get('Idempotency-Key'))
  expect(keys[0]).toBeTruthy()
  expect(keys[0]).toBe(keys[1])
  expect(w.remove(id)).toBe(false)
  expect(w.undo()).toBe(false)
  expect(await w.withdraw()).toBe(true)
  expect(JSON.parse(String(fetch.mock.calls.at(-1)?.[1]?.body))).toEqual({
    version: 4,
    binding: 'b1',
  })
  expect(w.remove(id)).toBe(true)
})

it('自动保存只确认在途快照，允许继续编辑并保留选中和历史', async () => {
  const { w, fetch } = await setup()
  expect(await w.autosave()).toBe(false)
  w.add(1, 3)
  const id = w.items[0].id
  w.select(id)
  let respond!: (response: Response) => void
  fetch.mockReturnValueOnce(
    new Promise((resolve) => {
      respond = resolve
    }),
  )
  const saving = w.autosave()
  expect(w.status).toBe('autosaving')
  expect(w.canEditItems).toBe(true)
  expect(w.setLabel(id, 'SF')).toBe(true)
  expect(await w.autosave()).toBe(false)
  expect(await w.save()).toBe(false)
  expect(await w.open('two')).toBe(false)
  expect(await w.submit()).toBe(false)
  expect(fetch).toHaveBeenCalledTimes(3)
  respond(Response.json({ ...copy, version: 4 }))
  expect(await saving).toBe(true)
  expect(w.status).toBe('dirty')
  expect(w.selectedId).toBe(id)
  expect(w.items[0].label).toBe('SF')
  w.undo()
  expect(w.dirty).toBe(false)
  w.redo()
  fetch.mockResolvedValueOnce(Response.json({ ...copy, version: 5 }))
  await w.autosave()
  expect(JSON.parse(String(fetch.mock.calls.at(-1)?.[1]?.body))).toMatchObject({
    version: 4,
    items: [{ id, labels: ['SF'] }],
  })
  expect(w.status).toBe('autosaved')
  expect(w.selectedId).toBe(id)
  expect(w.canUndo).toBe(true)
})

it('自动保存失败保留工作，重试复用请求标识，冲突后停止写入', async () => {
  const { w, fetch } = await setup()
  w.add(1, 3)
  fetch
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(Response.json({ message: '版本已变化' }, { status: 409 }))
  expect(await w.autosave()).toBe(false)
  expect(w.status).toBe('autosaveFailed')
  expect(w.dirty).toBe(true)
  expect(await w.autosave()).toBe(false)
  expect(w.conflict).toBe(true)
  expect(await w.autosave()).toBe(false)
  expect(fetch).toHaveBeenCalledTimes(4)
  expect(fetch.mock.calls[2][1]).toEqual(fetch.mock.calls[3][1])
  expect(w.items[0].text).toBe('𠮷乙')
})
