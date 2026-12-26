import { afterEach, expect, it, vi } from 'vitest'
import { useWorkbench } from './index'
import {
  decisionSummary,
  originalRows,
  proposals,
  sharedItems,
  type ReviewCopy,
} from './adjudication'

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
  range,
  rangeConfirmed: false,
  confirmed: [],
  items: [common],
}

async function setup(initial = copy) {
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json([initial]))
    .mockResolvedValueOnce(Response.json(initial))
  vi.stubGlobal('fetch', fetch)
  const w = useWorkbench(undefined, true)
  await w.init()
  return { w, fetch }
}

afterEach(() => vi.unstubAllGlobals())

it('原始提交按原文顺序列出所有标注，同范围异标签分列，同标签合并来源', () => {
  const alternate = { ...whole, id: 'd', labels: ['SM'] }
  const rows = originalRows([
    { source: '甲', range, items: [common] },
    { source: '乙', range, items: [whole, { ...common, id: 'e' }] },
    { source: '丙', range, items: [alternate] },
  ])
  expect(rows).toEqual([
    { item: whole, sources: ['乙'] },
    { item: alternate, sources: ['丙'] },
    { item: common, sources: ['甲', '乙'] },
  ])
})

it('五人提交按整组分段与标签合并，相同方案中的共享条目只提取一次', () => {
  const [first, second] = split
  const alternate = { ...first, id: 'd', labels: ['SM'] }
  const people = ['甲', '乙', '丙', '丁', '戊']
  const plans = proposals(
    {
      id: 'g',
      candidates: [
        { item: second, sources: ['甲', '丙', '丁', '戊'] },
        { item: first, sources: ['戊', '甲', '丁'] },
        { item: whole, sources: ['乙'] },
        { item: alternate, sources: ['丙'] },
      ],
    },
    people,
  )
  expect(plans.map(({ name, items, sources }) => [name, sources, items])).toEqual([
    ['A', ['甲', '丁', '戊'], [first, second]],
    ['B', ['乙'], [whole]],
    ['C', ['丙'], [alternate, second]],
  ])
  expect(sharedItems(plans)).toEqual([{ item: second, names: ['A', 'C'] }])
  expect(sharedItems(plans.slice(0, 2))).toEqual([])
  expect(decisionSummary(plans, [second])).toBe('自定义保留 1 条')
  expect(decisionSummary(plans, [second, { ...alternate, id: 'redrawn' }])).toBe('已采纳方案 C')
  expect(decisionSummary(plans, [first, second])).toBe('已采纳方案 A')
  expect(decisionSummary(plans, [{ ...first, labels: ['Non'] }, second])).toBe('自定义保留 2 条')
  expect(decisionSummary(plans, [])).toBe('已舍弃')
})

it('部分提交仅列非空方案，总人数仍包括未标注者，整组舍弃后可改判', async () => {
  const sources = ['甲', '乙', '丙', '丁', '戊']
  const group = { id: 'g', candidates: [{ item: whole, sources: ['乙', '丙', '丁'] }] }
  const plans = proposals(group, sources)
  expect(plans.map(({ name, sources, items }) => [name, sources, items])).toEqual([
    ['A', ['乙', '丙', '丁'], [whole]],
  ])
  const { w } = await setup({
    ...copy,
    groups: [group],
    submissions: sources.map((source) => ({
      source,
      range,
      items: [...(plans.find((plan) => plan.sources.includes(source))?.items ?? []), common],
    })),
  })
  w.setRange(range.start, range.end)
  expect(w.items.map((item) => item.id)).toEqual(['common'])
  expect(w.pending).toHaveLength(1)
  expect(w.doc?.comparison?.submissions).toHaveLength(5)
  expect(w.decisions).toEqual([])
  w.choose('g', [])
  expect(w.decide('g', true)).toBe(true)
  expect(w.pending).toEqual([])
  expect(w.decisions).toMatchObject([{ id: 'g', number: 1, text: whole.text, kept: [] }])
  expect(w.decide('g', false)).toBe(true)
  expect(w.pending).toHaveLength(1)
  w.choose(
    'g',
    plans[0].items.map((item) => item.id),
  )
  expect(w.decide('g', true)).toBe(true)
  expect(w.decisions[0].kept.map((item) => item.id)).toEqual([whole.id])
  expect(w.decisions[0].summary).toBe('已采纳方案 A')
  expect(w.items.map((item) => item.id)).toEqual([whole.id, 'common'])
})

it('裁定决定随撤销重做和重新加载恢复，改动关联条目时只重开相应组', async () => {
  const groups = [...copy.groups, { id: 'h', candidates: [{ item: common, sources: ['甲'] }] }]
  const initial = { ...copy, groups, items: [whole], rangeConfirmed: true, confirmed: ['h', 'g'] }
  const { w, fetch } = await setup(initial)
  expect(w.pending).toEqual([])
  expect(w.decisions.map((entry) => [entry.number, entry.kept.length])).toEqual([
    [1, 1],
    [2, 0],
  ])
  w.remove(whole.id)
  expect(w.pending.map((group) => group.id)).toEqual(['g'])
  expect(w.decisions.map((entry) => entry.number)).toEqual([2])
  w.undo()
  expect(w.pending).toEqual([])
  w.redo()
  expect(w.decisions.map((entry) => entry.id)).toEqual(['h'])
  fetch.mockResolvedValueOnce(Response.json(initial))
  await w.reload()
  expect(w.decisions.map((entry) => entry.kept.length)).toEqual([1, 0])
  expect(w.decisions.map((entry) => entry.summary)).toEqual(['已采纳方案 B', '已舍弃'])
})

it('裁定自动保存回执丢失后暂停新写入，核实原请求只确认发出时的快照', async () => {
  const { w, fetch } = await setup()
  w.setRange(range.start, range.end)
  fetch.mockRejectedValueOnce(new Error('offline'))
  const saving = w.autosave()
  expect(w.choose('g', ['a'])).toBe(true)
  expect(await saving).toBe(false)
  expect(w.uncertain).toBe(true)
  expect(await w.reset()).toBe(false)
  expect(await w.open('two')).toBe(false)
  expect(await w.save()).toBe(false)
  const receipt = { ...copy, version: 2, rangeConfirmed: true }
  fetch
    .mockResolvedValueOnce(Response.json(receipt))
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(Response.json(receipt))
  expect(await w.retry()).toBe(false)
  expect(await w.retry()).toBe(true)
  expect(fetch.mock.calls[2]).toEqual(fetch.mock.calls[3])
  expect(fetch.mock.calls.slice(4).every(([, request]) => request?.method === 'GET')).toBe(true)
  expect(w.uncertain).toBe(false)
  expect(w.doc?.version).toBe(2)
  expect(w.dirty).toBe(true)
  expect(w.items[0].id).toBe('a')
})

it('核实时发现较新版本则保留本地裁定并停写，权限失效时清除副本', async () => {
  const { w, fetch } = await setup()
  w.setRange(range.start, range.end)
  fetch
    .mockResolvedValueOnce(Response.json({}, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ ...copy, version: 2 }))
    .mockResolvedValueOnce(Response.json({ ...copy, version: 3 }))
  expect(await w.save()).toBe(false)
  expect(await w.retry()).toBe(false)
  expect(w.conflict).toBe(true)
  expect(w.review?.rangeConfirmed).toBe(true)
  expect(await w.save()).toBe(false)
  fetch.mockResolvedValueOnce(Response.json({ message: '裁定权限已失效' }, { status: 403 }))
  expect(await w.reload()).toBe(false)
  expect(w.doc).toBeNull()
  expect(w.documents).toEqual([])
  expect(w.items).toEqual([])
  expect(w.dirty).toBe(false)
})

it('旧版服务没有连续范围时禁止打开和保存裁定副本', async () => {
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json([copy]))
    .mockResolvedValueOnce(Response.json({ ...copy, range: undefined, ranges: [range] }))
  vi.stubGlobal('fetch', fetch)
  const w = useWorkbench(undefined, true)
  expect(await w.init()).toBe(false)
  expect(w.error).toContain('版本不匹配')
  expect(w.doc).toBeNull()
  expect(await w.save()).toBe(false)
  expect(fetch).toHaveBeenCalledTimes(2)
})

it('原始提交范围分离时仍可划选中间文字，旧草稿需重新核对并保留已有决定', async () => {
  const legacy = {
    ...copy,
    legacyCoverage: true,
    confirmed: ['g', 'h'],
    groups: [
      { id: 'g', candidates: [{ item: split[0], sources: ['甲'] }] },
      { id: 'h', candidates: [{ item: common, sources: ['乙'] }] },
    ],
    submissions: [
      { source: '甲', range: { start: 0, end: 1 }, items: [split[0]] },
      { source: '乙', range: { start: 4, end: 6 }, items: [common] },
    ],
  }
  const { w, fetch } = await setup(legacy)
  expect(w.add(1, 4)).toBe(false)
  expect(w.setRange(range.start, range.end)).toBe(true)
  expect(w.add(1, 4)).toBe(true)
  expect(w.items[0].text).toBe('乙丙丁')
  expect(w.undo()).toBe(true)
  expect(w.review?.confirmed).toEqual(['g', 'h'])
  fetch.mockResolvedValueOnce(
    Response.json({ ...legacy, legacyCoverage: false, version: 2, rangeConfirmed: true }),
  )
  expect(await w.save()).toBe(true)
  expect(JSON.parse(String(fetch.mock.calls.at(-1)?.[1]?.body))).toEqual({
    version: 1,
    binding: 'v1',
    range,
    items: [common],
    rangeConfirmed: true,
    confirmed: ['g', 'h'],
  })
  expect(w.undo()).toBe(true)
  fetch.mockResolvedValueOnce(Response.json({ message: '请重新确认范围' }, { status: 422 }))
  expect(await w.save()).toBe(false)
  expect(w.error).toContain('重新确认')
  expect(w.review?.confirmed).toEqual(['g', 'h'])
  expect(w.setRange(range.start, range.end)).toBe(true)
  expect(w.items[0].id).toBe(common.id)
})

it('确认范围后可处理条目，越界项可保存，不能定稿', async () => {
  const { w, fetch } = await setup()
  expect(w.remove(common.id)).toBe(false)
  expect(w.choose('g', ['a'])).toBe(false)
  expect(w.decide('g', true)).toBe(false)
  expect(w.setRange(2, 2)).toBe(false)
  expect(w.setRange(0, 7)).toBe(false)
  const next = { start: 0, end: 5 }
  expect(w.setRange(next.start, next.end)).toBe(true)
  expect(w.redraw(common.id, 3, 6)).toBe(false)
  expect(w.issues[0].id).toBe(common.id)
  expect(w.decide('g', true)).toBe(false)
  w.choose('g', [])
  w.decide('g', true)
  expect(await w.submit()).toBe(false)
  fetch.mockResolvedValueOnce(
    Response.json({ ...copy, version: 2, range: next, rangeConfirmed: true, confirmed: ['g'] }),
  )
  expect(await w.save()).toBe(true)
  const [path, init] = fetch.mock.calls.at(-1)!
  expect(path).toBe('/api/adjudications/one/draft')
  expect(JSON.parse(String(init?.body))).toEqual({
    range: next,
    items: [common],
    rangeConfirmed: true,
    confirmed: ['g'],
    version: 1,
    binding: 'v1',
  })
  expect(w.redraw(common.id, 4, 5)).toBe(true)
  expect(w.origin.get(common.id)).toBe('裁定增改')
  expect(w.issues).toEqual([])
})

it('整组采纳和逐条取舍可撤销，增改关联片段后撤销该组确认，原提交不变', async () => {
  const { w } = await setup()
  w.setRange(range.start, range.end)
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
  w.decide('g', true)
  expect(w.decisions[0].summary).toBe('自定义保留 1 条')
  w.undo()
  w.undo()
  expect(w.pending).toHaveLength(0)
  expect(w.decisions[0].summary).toBe('已采纳方案 A')
  w.decide('g', false)
  w.choose('g', [])
  w.add(0, 2)
  expect(w.choose('g', ['c'])).toBe(false)
  expect(w.doc?.comparison?.submissions).toEqual(copy.submissions)
})

it('重新比对清空历史，定稿后不能修改、重置或撤回', async () => {
  const { w, fetch } = await setup()
  w.setRange(range.start, range.end)
  w.choose('g', ['a'])
  fetch.mockResolvedValueOnce(Response.json({ ...copy, version: 2 }))
  expect(await w.reset()).toBe(true)
  expect(fetch.mock.calls.at(-1)?.[0]).toBe('/api/adjudications/one/reset')
  expect(w.canUndo).toBe(false)
  expect(w.review?.rangeConfirmed).toBe(false)
  w.setRange(range.start, range.end)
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
  expect(w.decisions[0].summary).toBe('已舍弃')
  expect(await w.reset()).toBe(false)
  expect(await w.withdraw()).toBe(false)
  expect(w.decide('g', false)).toBe(false)
  expect(w.remove(common.id)).toBe(false)
})
