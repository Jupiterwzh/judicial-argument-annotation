import { afterEach, expect, it, vi } from 'vitest'
import { useWorkbench } from './index'
import { mergeRanges, type ReviewCopy } from './adjudication'

const text = '𠮷乙丙丁戊己'
const range = { start: 0, end: 6 }
function segment(id: string, start: number, end: number) {
  return { id, start, end, text: Array.from(text).slice(start, end).join(''), labels: ['SF'] }
}
const common = segment('common', 4, 6)
const split = [segment('a', 0, 1), segment('b', 1, 3)]
const whole = segment('c', 0, 3)
const copy: ReviewCopy = {
  id: 'one',
  title: '裁定',
  submitted: false,
  text,
  version: 1,
  binding: 'v1',
  labels: [
    {
      code: 'SF',
      parent: null,
      name: '个别事实',
      description: '',
      terminal: true,
      proposition: true,
      individual: true,
      normative: false,
    },
  ],
  submissions: [
    { source: '甲', range, items: [...split, common] },
    { source: '乙', range, items: [whole, common] },
  ],
  groups: [
    {
      id: 'g',
      candidates: [
        ...split.map((item) => ({ item, sources: ['甲'] })),
        { item: whole, sources: ['乙'] },
      ],
    },
  ],
  ranges: [range],
  rangeConfirmed: false,
  confirmed: [],
  items: [common],
}

async function setup() {
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json([copy]))
    .mockResolvedValueOnce(Response.json(copy))
  vi.stubGlobal('fetch', fetch)
  const w = useWorkbench(undefined, true)
  await w.init()
  return { w, fetch }
}

afterEach(() => vi.unstubAllGlobals())

it('确认多段范围后可处理条目，跨间隙项可保存，不能定稿', async () => {
  const { w, fetch } = await setup()
  expect(w.remove(common.id)).toBe(false)
  expect(w.choose('g', ['a'])).toBe(false)
  expect(w.decide('g', true)).toBe(false)
  expect(w.confirmRange([])).toBe(false)
  const ranges = mergeRanges([
    { start: 5, end: 6 },
    { start: 1, end: 3 },
    { start: 0, end: 1 },
    { start: 1, end: 4 },
  ])
  expect(ranges).toEqual([
    { start: 0, end: 4 },
    { start: 5, end: 6 },
  ])
  expect(w.confirmRange(ranges)).toBe(true)
  expect(w.redraw(common.id, 3, 6)).toBe(false)
  expect(w.issues[0].id).toBe(common.id)
  expect(w.decide('g', true)).toBe(false)
  w.choose('g', [])
  w.decide('g', true)
  expect(await w.submit()).toBe(false)
  fetch.mockResolvedValueOnce(
    Response.json({ ...copy, version: 2, ranges, rangeConfirmed: true, confirmed: ['g'] }),
  )
  expect(await w.save()).toBe(true)
  const [path, init] = fetch.mock.calls.at(-1)!
  expect(path).toBe('/api/adjudications/one/draft')
  expect(JSON.parse(String(init?.body))).toEqual({
    ranges,
    items: [common],
    rangeConfirmed: true,
    confirmed: ['g'],
    version: 1,
    binding: 'v1',
  })
  expect(w.redraw(common.id, 5, 6)).toBe(true)
  expect(w.origin.get(common.id)).toBe('裁定增改')
  expect(w.issues).toEqual([])
})

it('整组采纳和逐条取舍可撤销，增改关联片段后撤销该组确认，原提交不变', async () => {
  const { w } = await setup()
  w.confirmRange([range])
  expect(await w.submit()).toBe(false)
  expect(w.choose('g', ['a', 'c'])).toBe(false)
  expect(w.choose('g', ['a', 'b'])).toBe(true)
  expect(w.items.map((item) => item.text)).toEqual(['𠮷', '乙丙', '戊己'])
  w.choose('g', ['c'])
  w.undo()
  expect(w.items.map((item) => item.id)).toEqual(['a', 'b', 'common'])
  w.decide('g', true)
  expect(w.pending).toHaveLength(0)
  expect(w.choose('g', [])).toBe(false)
  w.remove('b')
  expect(w.pending).toHaveLength(1)
  w.undo()
  expect(w.pending).toHaveLength(0)
  w.decide('g', false)
  w.choose('g', [])
  w.add(0, 2)
  expect(w.choose('g', ['c'])).toBe(false)
  expect(w.doc?.comparison?.submissions).toEqual(copy.submissions)
})

it('重新比对清空历史，定稿后不能修改、重置或撤回', async () => {
  const { w, fetch } = await setup()
  w.confirmRange([range])
  w.choose('g', ['a'])
  fetch.mockResolvedValueOnce(Response.json({ ...copy, version: 2 }))
  expect(await w.reset()).toBe(true)
  expect(fetch.mock.calls.at(-1)?.[0]).toBe('/api/adjudications/one/reset')
  expect(w.canUndo).toBe(false)
  expect(w.review?.rangeConfirmed).toBe(false)
  w.confirmRange([range])
  w.choose('g', [])
  w.undo()
  expect(w.decide('g', true)).toBe(false)
  w.redo()
  w.decide('g', true)
  fetch.mockResolvedValueOnce(
    Response.json({ ...copy, version: 3, submitted: true, rangeConfirmed: true, confirmed: ['g'] }),
  )
  expect(await w.submit()).toBe(true)
  expect(fetch.mock.calls.at(-1)?.[0]).toBe('/api/adjudications/one/finalize')
  expect(await w.reset()).toBe(false)
  expect(await w.withdraw()).toBe(false)
  expect(w.decide('g', false)).toBe(false)
  expect(w.remove(common.id)).toBe(false)
})
