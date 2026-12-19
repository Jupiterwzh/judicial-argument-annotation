import { afterEach, expect, it, vi } from 'vitest'
import { expression, type Ref, type RelationCopy, type Row } from './relations'
import { useRelations } from './useRelations'

const a: Ref = { kind: 'P', id: 'P1' }
const b: Ref = { kind: 'P', id: 'P2' }
const inner: Row = { id: 'R1', type: 'X', args: [a, b] }
const outer: Row = { id: 'R2', type: 'Y', args: [{ kind: 'R', id: 'R1' }, b] }
const copy: RelationCopy = {
  title: '案件', id: 'test', text: '甲乙', range: { start: 0, end: 2 }, items: [], labels: [],
  version: 2, binding: 'baseline', guideVersion: 'guide', labelVersion: 'labels',
  rows: [inner, outer], roles: { P2: '结论' }, nextNumber: 3, submitted: false, canWithdraw: false,
  types: ['X', 'Y'].map(code => ({
    code, name: code, description: '', min: 2, max: code === 'X' ? null : 2, ordered: code === 'Y',
    symbol: 'joint', slots: [{ name: '成员', proposition: true, individual: null, relations: [] }],
  })),
}
const empty = { rows: [], roles: {}, cascaded: ['R2'], review: [] }
const tick = () => new Promise(resolve => setTimeout(resolve, 0))

async function setup() {
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(Response.json(copy))
    .mockImplementation(async url => Response.json(String(url).endsWith('preview') ? empty : [a, b]))
  vi.stubGlobal('fetch', fetch)
  const w = useRelations()
  await w.load(copy.id)
  return { w, fetch }
}

afterEach(() => vi.unstubAllGlobals())

it('按规范调整参数数量，保留空位并按位置查询，嵌套显示依照引用层级', async () => {
  const { w, fetch } = await setup()
  expect(expression(outer, copy.rows)).toBe('Y(X(P1,P2),P2)')
  w.start('add')
  w.setArgs([a, b, null])
  expect(JSON.parse(String(fetch.mock.calls.at(-1)![1]?.body))).toMatchObject({
    position: 2, partial: { id: 'R3', type: 'X', args: [a, b, null] }, rows: copy.rows,
  })
  expect(w.write('submit')).toBe(false)
  w.changeType('Y')
  expect(w.edit!.partial.args).toEqual([a, b])
  w.cancel()
  await tick()
  expect(w.preview).toBeUndefined()
  expect(w.candidates).toEqual([])
})

it('删除预览不会改图，确认后可整体撤销和重做，编号和角色随快照恢复', async () => {
  const { w } = await setup()
  w.start('delete', [], inner)
  await tick()
  expect(w.preview?.cascaded).toEqual(['R2'])
  expect(w.table.rows).toEqual(copy.rows)
  w.apply()
  expect(w.table).toEqual({ rows: [], roles: {}, nextNumber: 3 })
  w.undo()
  expect(w.table.rows).toEqual(copy.rows)
  expect(w.table.roles).toEqual(copy.roles)
  expect(w.dirty).toBe(false)
  w.redo()
  expect(w.dirty).toBe(true)
})

it('保存仅发送已确认的结果，保存时本地可改选，回执后按新版本重查', async () => {
  const { w, fetch } = await setup()
  w.start('replace', [], inner)
  await tick()
  fetch.mockResolvedValueOnce(Response.json({ ...copy, version: 3 }))
  const writing = w.write('draft')
  expect(w.preview).toBeUndefined()
  w.setArgs([b, null])
  const call = fetch.mock.calls.at(-1)!
  expect(call[0]).toMatch(/draft$/)
  expect(JSON.parse(String(call[1]?.body))).toEqual({
    binding: copy.binding, version: 2, rows: copy.rows, nextNumber: 3,
  })
  await writing
  expect(JSON.parse(String(fetch.mock.calls.at(-1)![1]?.body))).toMatchObject({
    version: 3, partial: { args: [b, null] },
  })
  expect(w.write('submit')).toBe(false)
})

it('超时冻结写入，复用原键与原文，发现其他设备已更新时阻止覆盖', async () => {
  const { w, fetch } = await setup()
  fetch.mockRejectedValueOnce(new Error('offline'))
  await w.write('draft')
  expect(w.write('submit')).toBe(false)
  fetch.mockResolvedValueOnce(Response.json({ ...copy, version: 3 }))
    .mockResolvedValueOnce(Response.json({ ...copy, version: 4 }))
  await w.retry()
  const [, first, retry] = fetch.mock.calls
  expect(retry[1]?.body).toBe(first[1]?.body)
  expect(retry[1]?.headers).toEqual(first[1]?.headers)
  expect(w.conflict).toBe(true)
  expect(w.write('draft')).toBe(false)
})

it.each([403, 409])('迟到的 %i 响应使同一打开实例的后续预览失效', async status => {
  const { w, fetch } = await setup()
  let resolve!: (response: Response) => void
  fetch.mockImplementationOnce(() => new Promise(done => { resolve = done }))
  w.start('delete', [], inner)
  w.cancel()
  w.start('delete', [], outer)
  await tick()
  expect(w.preview).toBeDefined()
  resolve(Response.json({ message: '不可编辑' }, { status }))
  await tick()
  w.apply()
  expect(w.preview).toBeUndefined()
  if (status === 403) expect(w.doc).toBeUndefined()
  else {
    expect(w.table.rows).toEqual(copy.rows)
    expect(w.edit?.partial.id).toBe(outer.id)
    expect(w.conflict).toBe(true)
  }
})
