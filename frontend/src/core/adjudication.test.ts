import { afterEach, expect, it, vi } from 'vitest'
import { useWorkbench, type Segment } from './index'
import {
  asWorkbenchCopy,
  describeGroup,
  originalRows,
  prepareGroups,
  rangeNoticeKey,
  sameItem,
  type ReviewCopy,
} from './adjudication'
import { describe } from './annotations'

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

it('条目按完整标签路径区分，相同起止位置和标签的不同编号归为一条', () => {
  const first = { ...whole, labels: ['A', 'SF'] }
  const other = { ...whole, labels: ['B', 'SF'] }
  const duplicate = { ...first, id: 'another' }
  expect(sameItem(first, duplicate)).toBe(true)
  expect(sameItem(first, other)).toBe(false)
  expect(
    originalRows([
      { source: '甲', range, items: [first] },
      { source: '乙', range, items: [other] },
      { source: '丙', range, items: [duplicate] },
    ]),
  ).toEqual([
    { item: first, sources: ['甲', '丙'] },
    { item: other, sources: ['乙'] },
  ])
})

it('五人提交按原文起止位置排列，保留各条完整来源，摘要只计保留条数', () => {
  const [first, second] = split
  const alternate = { ...first, id: 'd', labels: ['SM'] }
  const people = ['甲', '乙', '丙', '丁', '戊']
  const group = {
    id: 'g',
    candidates: [
      { item: second, sources: ['甲', '丙', '丁', '戊'] },
      { item: first, sources: ['戊', '甲', '丁'] },
      { item: whole, sources: ['乙'] },
      { item: alternate, sources: ['丙'] },
    ],
  }
  const submissions = people.map((source) => ({
    source,
    range,
    items: group.candidates.filter((c) => c.sources.includes(source)).map((c) => c.item),
  }))
  const [prepared] = prepareGroups({ groups: [group], submissions }, Array.from(text))
  expect(prepared.total).toBe(5)
  expect(prepared.candidates.map(({ item }) => item)).toEqual([first, alternate, whole, second])
  expect(prepared.candidates[3].sources).toEqual(['甲', '丙', '丁', '戊'])
  expect(group.candidates[0].item).toBe(second)
  function summary(items: Segment[]) {
    return describeGroup(prepared, describe(items, copy.labels), range, true).summary
  }
  expect(summary([second])).toBe('已保留 1 条')
  expect(summary([second, { ...alternate, id: 'redrawn' }])).toBe('已保留 2 条')
  expect(summary([first, second])).toBe('已保留 2 条')
  expect(summary([{ ...first, labels: ['Non'] }, second])).toBe('已保留 2 条')
  expect(summary([])).toBe('已舍弃')
})

it('部分提交的来源只列标注者，总人数仍包括未标注者，整组舍弃后可改判', async () => {
  const sources = ['甲', '乙', '丙', '丁', '戊']
  const group = { id: 'g', candidates: [{ item: whole, sources: ['乙', '丙', '丁'] }] }
  const { w } = await setup({
    ...copy,
    groups: [group],
    submissions: sources.map((source) => ({
      source,
      range,
      items: group.candidates[0].sources.includes(source) ? [whole, common] : [common],
    })),
  })
  expect(w.items.map((item) => item.id)).toEqual(['common'])
  expect(w.pending).toHaveLength(1)
  expect(w.groups[0]).toMatchObject({
    total: 5,
    confirmed: false,
    sources: [{ name: '乙' }, { name: '丙' }, { name: '丁' }],
    candidates: [{ item: whole, sources: ['乙', '丙', '丁'] }],
    difference: '部分提交',
  })
  expect(w.choose('g', { source: '甲' })).toBe(false)
  expect(w.canUndo).toBe(false)
  expect(w.choose('g', { source: '乙' })).toBe(true)
  expect(w.groups[0].sources.every((entry) => entry.selected)).toBe(true)
  expect(w.choose('g', { source: '丁' })).toBe(true)
  expect(w.groups[0].sources.every((entry) => !entry.selected)).toBe(true)
  expect(w.decide('g', 'discard')).toBe(true)
  expect(w.pending).toEqual([])
  expect(w.groups).toMatchObject([{ id: 'g', confirmed: true, text: whole.text, kept: [] }])
  expect(w.decide('g', 'reopen')).toBe(true)
  expect(w.pending).toHaveLength(1)
  expect(w.choose('g', whole.id)).toBe(true)
  expect(w.decide('g', 'confirm')).toBe(true)
  expect(w.groups[0].kept.map((item) => item.id)).toEqual([whole.id])
  expect(w.groups[0].summary).toBe('已保留 1 条')
  expect(w.items.map((item) => item.id)).toEqual([whole.id, 'common'])
})

it('来源状态由当前条目推导，部分保留只补缺，全部保留再点则连同多人标注的条目一起移除', async () => {
  const [left, right] = split
  const alternate = { ...left, id: 'd', labels: ['SM'] }
  const group = {
    id: 'g',
    candidates: [
      { item: left, sources: ['甲'] },
      { item: right, sources: ['甲', '丙'] },
      { item: alternate, sources: ['丙'] },
      { item: whole, sources: ['乙'] },
    ],
  }
  const { w } = await setup({
    ...copy,
    groups: [group],
    submissions: [...copy.submissions, { source: '丙', range, items: [alternate, right, common] }],
  })
  const ids = () => w.items.map((item) => item.id)
  const select = (source: string) => w.choose('g', { source })
  expect(select('甲')).toBe(true)
  expect(ids()).toEqual(['a', 'b', 'common'])
  expect(w.pending).toHaveLength(1)
  expect(w.groups[0].sources).toMatchObject([
    { name: '甲', selected: true, partial: false },
    { name: '乙', selected: false, partial: false, reason: expect.stringContaining('冲突') },
    { name: '丙', selected: false, partial: true, reason: expect.stringContaining('冲突') },
  ])
  expect(select('丙')).toBe(false)
  expect(w.undo()).toBe(true)
  expect(ids()).toEqual(['common'])
  expect(w.redo()).toBe(true)
  expect(w.choose('g', 'b')).toBe(true)
  expect(select('丙')).toBe(false)
  expect(ids()).toEqual(['a', 'common'])
  expect(w.undo()).toBe(true)
  expect(w.choose('g', 'a')).toBe(true)
  expect(w.groups[0].sources[2]).toMatchObject({ partial: true, selected: false })
  expect(select('丙')).toBe(true)
  expect(ids()).toEqual(['d', 'b', 'common'])
  expect(w.undo()).toBe(true)
  expect(ids()).toEqual(['b', 'common'])
  expect(w.redo()).toBe(true)
  expect(select('丙')).toBe(true)
  expect(ids()).toEqual(['common'])
  expect(w.undo()).toBe(true)
  expect(w.decide('g', 'confirm')).toBe(true)
  expect(select('丙')).toBe(false)
  expect(w.review).toEqual({ confirmed: ['g'] })
})

it('按来源保留遇到冲突或越界不部分写入，移除时不影响已重划到组外的条目', async () => {
  const { w } = await setup()
  expect(w.setRange(1, 6)).toBe(true)
  expect(w.groups[0].sources[0].reason).toContain('超出裁判理由范围')
  expect(w.choose('g', { source: '甲' })).toBe(false)
  expect(w.items.map((item) => item.id)).toEqual(['common'])
  expect(w.undo()).toBe(true)
  expect(w.choose('g', 'a')).toBe(true)
  expect(w.decide('g', 'confirm')).toBe(true)
  expect(w.redraw('a', 3, 4)).toBe(true)
  expect(w.decide('g', 'reopen')).toBe(true)
  expect(w.choose('g', { source: '甲' })).toBe(true)
  expect(w.items[0].id).not.toBe('a')
  expect(w.choose('g', { source: '甲' })).toBe(true)
  expect(w.items.map((item) => item.id)).toEqual(['a', 'common'])
})

it('裁定决定随撤销重做和重新加载恢复，删除关联条目仅更新摘要', async () => {
  const groups = [...copy.groups, { id: 'h', candidates: [{ item: common, sources: ['甲'] }] }]
  const initial = { ...copy, groups, items: [whole], confirmed: ['h', 'g'] }
  const { w, fetch } = await setup(initial)
  expect(w.pending).toEqual([])
  expect(w.groups.map((entry) => [entry.id, entry.kept.length])).toEqual([
    ['g', 1],
    ['h', 0],
  ])
  w.remove(whole.id)
  expect(w.pending).toEqual([])
  expect(w.groups.map((entry) => entry.summary)).toEqual(['已舍弃', '已舍弃'])
  w.undo()
  expect(w.pending).toEqual([])
  w.redo()
  expect(w.groups.map((entry) => entry.id)).toEqual(['g', 'h'])
  fetch.mockResolvedValueOnce(Response.json(initial))
  await w.reload()
  expect(w.groups.map((entry) => entry.kept.length)).toEqual([1, 0])
  expect(w.groups.map((entry) => entry.summary)).toEqual(['已保留 1 条', '已舍弃'])
})

it('裁定自动保存回执丢失后暂停新写入，核实原请求只确认发出时的快照', async () => {
  const { w, fetch } = await setup()
  w.setRange(1, 6)
  fetch.mockRejectedValueOnce(new Error('offline'))
  const saving = w.autosave()
  expect(w.choose('g', 'b')).toBe(true)
  expect(await saving).toBe(false)
  expect(w.uncertain).toBe(true)
  expect(await w.reset()).toBe(false)
  expect(await w.open('two')).toBe(false)
  expect(await w.save()).toBe(false)
  const receipt = { ...copy, range: { start: 1, end: 6 }, version: 2 }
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
  expect(w.items[0].id).toBe('b')
})

it('核实时发现较新版本则保留本地裁定并停写，权限失效时清除副本', async () => {
  const { w, fetch } = await setup()
  fetch
    .mockResolvedValueOnce(Response.json({}, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ ...copy, version: 2 }))
    .mockResolvedValueOnce(Response.json({ ...copy, version: 3 }))
  expect(await w.save()).toBe(false)
  expect(await w.retry()).toBe(false)
  expect(w.conflict).toBe(true)
  expect(w.range).toEqual(range)
  expect(await w.save()).toBe(false)
  fetch.mockResolvedValueOnce(Response.json({ message: '裁定权限已失效' }, { status: 403 }))
  expect(await w.reload()).toBe(false)
  expect(w.doc).toBeNull()
  expect(w.documents).toEqual([])
  expect(w.items).toEqual([])
  expect(w.dirty).toBe(false)
})

it('各份提交的范围分离时仍可划选中间文字，撤销后保留分歧决定', async () => {
  const separated = {
    ...copy,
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
  const { w } = await setup(separated)
  expect(w.add(1, 4)).toBe(true)
  expect(w.items[0].text).toBe('乙丙丁')
  expect(w.undo()).toBe(true)
  expect(w.review?.confirmed).toEqual(['g', 'h'])
})

it('仅当原始提交范围不一致时提醒，按任务绑定和原始范围记忆，与草稿调整无关', () => {
  const current = asWorkbenchCopy(copy)
  expect(rangeNoticeKey(current)).toBeUndefined()
  const submissions = [copy.submissions[0], { ...copy.submissions[1], range: { start: 1, end: 6 } }]
  const other = asWorkbenchCopy({ ...copy, submissions })
  const key = rangeNoticeKey(other)
  expect(key).toBeTruthy()
  expect(rangeNoticeKey({ ...other, range: { start: 2, end: 6 }, version: 2 })).toBe(key)
  expect(rangeNoticeKey({ ...other, binding: 'v2' })).not.toBe(key)
  expect(rangeNoticeKey({ ...other, submitted: true })).toBeUndefined()
  expect(
    rangeNoticeKey(
      asWorkbenchCopy({
        ...copy,
        submissions: [submissions[0], { ...submissions[1], range: { start: 2, end: 6 } }],
      }),
    ),
  ).not.toBe(key)
})

it('裁定无需确认即可开始，拒绝使已有结果越界的范围，未采纳的原件不限制范围', async () => {
  const { w, fetch } = await setup()
  expect(w.setRange(2, 2)).toBe(false)
  expect(w.setRange(0, 7)).toBe(false)
  expect(w.setRange(0, 5)).toBe(false)
  expect(w.range).toEqual(range)
  expect(w.items.map((item) => item.id)).toEqual([common.id])
  expect(w.canUndo).toBe(false)
  const next = { start: 1, end: 6 }
  expect(w.setRange(next.start, next.end)).toBe(true)
  expect(w.choose('g', 'a')).toBe(false)
  expect(w.choose('g', 'b')).toBe(true)
  expect(w.decide('g', 'confirm')).toBe(true)
  expect(w.setRange(2, 6)).toBe(false)
  expect(w.range).toEqual(next)
  expect(w.review?.confirmed).toEqual(['g'])
  expect(w.issues).toEqual([])
  fetch.mockResolvedValueOnce(
    Response.json({
      ...copy,
      version: 2,
      range: next,
      items: [split[1], common],
      confirmed: ['g'],
    }),
  )
  expect(await w.save()).toBe(true)
  const [path, init] = fetch.mock.calls.at(-1)!
  expect(path).toBe('/api/adjudications/one/draft')
  expect(JSON.parse(String(init?.body))).toEqual({
    range: next,
    items: [split[1], common],
    confirmed: ['g'],
    version: 1,
    binding: 'v1',
  })
  expect(w.redraw(common.id, 4, 5)).toBe(true)
  expect(w.origin.get(common.id)).toBe('裁定增改')
})

it('相邻条目可分别保留，重叠条目互斥，撤销重做和改判同步更新可选状态', async () => {
  const { w } = await setup()
  const choice = (id: string) => w.groups[0].candidates.find(({ item }) => item.id === id)!
  expect(w.choose('g', 'missing')).toBe(false)
  expect(w.choose('g', 'b')).toBe(true)
  expect(choice('c').reason).toContain(split[1].text)
  expect(choice('a').reason).toBe('')
  expect(w.choose('g', 'a')).toBe(true)
  expect(w.choose('g', 'c')).toBe(false)
  expect(w.items.map((item) => item.id)).toEqual(['a', 'b', 'common'])
  expect(w.undo()).toBe(true)
  expect(choice('a').selected).toBe(false)
  expect(choice('b').selected).toBe(true)
  expect(w.redo()).toBe(true)
  expect(w.decide('g', 'confirm')).toBe(true)
  expect(w.groups[0].summary).toBe('已保留 2 条')
  expect(w.choose('g', 'b')).toBe(false)
  expect(w.decide('g', 'reopen')).toBe(true)
  expect(w.choose('g', 'b')).toBe(true)
  expect(choice('c').reason).toContain(split[0].text)
  expect(w.choose('g', 'a')).toBe(true)
  expect(choice('c').reason).toBe('')
})

it('分歧期间仅可选取原件或调整范围，确认后立即解锁，撤销重做切换权限', async () => {
  const { w } = await setup()
  const expectReadOnly = () => {
    expect(w.resolving).toBe(true)
    expect(w.editable).toBe(true)
    expect(w.itemsReadOnly).toBe(true)
    expect(w.canEditItems).toBe(false)
    expect(w.add(3, 4)).toBe(false)
    expect(w.remove(common.id)).toBe(false)
    expect(w.redraw(common.id, 4, 5)).toBe(false)
    expect(w.split(common.id, 5)).toBe(false)
    expect(w.setLabel(common.id, '')).toBe(false)
  }
  expectReadOnly()
  expect(w.dirty).toBe(false)
  expect(w.setRange(1, 6)).toBe(true)
  expect(w.choose('g', 'b')).toBe(true)
  expectReadOnly()
  expect(w.remove('b')).toBe(false)
  expect(w.decide('g', 'confirm')).toBe(true)
  expect(w.resolving).toBe(false)
  expect(w.canEditItems).toBe(true)
  expect(w.undo()).toBe(true)
  expectReadOnly()
  expect(w.redo()).toBe(true)
  expect(w.add(3, 4)).toBe(true)
  expect(w.setLabel(w.items[1].id, 'SF')).toBe(true)
  expect(w.redraw(common.id, 4, 5)).toBe(true)
  expect(w.split('b', 2)).toBe(true)
  expect(w.remove('b')).toBe(true)
  expect(w.resolving).toBe(false)
  expect(w.groups[0].summary).toBe('已保留 1 条')
})

it('没有分歧时直接编辑，无须逐组确认', async () => {
  const { w } = await setup({ ...copy, groups: [] })
  expect(w.resolving).toBe(false)
  expect(w.add(0, 1)).toBe(true)
  expect(w.remove(common.id)).toBe(true)
})

it('改判须先同意撤销冲突，一次清空本组选择并保留相邻增改，可撤销重做和保存重载', async () => {
  const { w, fetch } = await setup({ ...copy, items: [...split, common], confirmed: ['g'] })
  expect(w.setLabel('b', '')).toBe(true)
  expect(w.add(3, 4)).toBe(true)
  const extra = segment(w.items[2].id, 3, 4)
  expect(w.setLabel(extra.id, 'SF')).toBe(true)
  const before = w.items
  expect(w.groups[0].modified.map((item) => item.id)).toEqual(['b'])
  expect(w.decide('g', 'reopen')).toBe(false)
  expect(w.items).toEqual(before)
  expect(w.review?.confirmed).toEqual(['g'])
  expect(w.decide('g', 'reset')).toBe(true)
  const items = [extra, common]
  const editingBase = { range, items, confirmed: ['g'] }
  expect(w.review?.editingBase).toEqual(editingBase)
  expect(w.groups[0]).toMatchObject({ kept: [], canConfirm: false, confirmed: false })
  expect(w.items.map((item) => item.id)).toEqual([extra.id, common.id])
  expect(w.remove(extra.id)).toBe(false)
  expect(w.undo()).toBe(true)
  expect(w.items).toEqual(before)
  expect(w.canEditItems).toBe(true)
  expect(w.review?.editingBase).toBeUndefined()
  expect(w.redo()).toBe(true)
  const reopened = { ...copy, version: 2, items, editingBase }
  fetch.mockResolvedValueOnce(Response.json(reopened))
  expect(await w.save()).toBe(true)
  expect(JSON.parse(String(fetch.mock.calls.at(-1)?.[1]?.body))).toMatchObject({
    confirmed: [],
    editingBase,
    items,
  })
  fetch.mockResolvedValueOnce(Response.json(reopened))
  expect(await w.reload()).toBe(true)
  expect(w.resolving).toBe(true)
  expect(w.review?.editingBase).toEqual(editingBase)
  expect(w.decide('g', 'confirm')).toBe(false)
  expect(w.choose('g', 'a')).toBe(true)
  expect(w.choose('g', 'b')).toBe(true)
  expect(w.decide('g', 'confirm')).toBe(true)
  expect(w.groups[0].summary).toBe('已保留 2 条')
  expect(w.review?.editingBase).toBeUndefined()
})

it('跨组手改整条撤销，其他受影响组重新确认但保留未冲突的选择，未受影响组不动', async () => {
  const left = segment('left', 3, 4)
  const right = segment('right', 4, 5)
  const shared = segment('cross', 2, 4)
  const last = segment('last', 5, 6)
  const groups = [
    ...copy.groups,
    {
      id: 'h',
      candidates: [left, right, segment('both', 3, 5)].map((item) => ({
        item,
        sources: [item === right || item === left ? '甲' : '乙'],
      })),
    },
    { id: 'i', candidates: [{ item: last, sources: ['甲'] }] },
  ]
  const { w } = await setup({
    ...copy,
    groups,
    confirmed: ['g', 'h', 'i'],
    items: [shared, right, last],
  })
  expect(w.decide('g', 'reset')).toBe(true)
  expect(w.review?.confirmed).toEqual(['i'])
  expect(w.items.map((item) => item.id)).toEqual(['right', 'last'])
  expect(w.groups[1].candidates.find(({ item }) => item.id === 'right')?.selected).toBe(true)
  expect(w.undo()).toBe(true)
  expect(w.review?.confirmed).toEqual(['g', 'h', 'i'])
  expect(w.items[0].id).toBe('cross')
  expect(w.redo()).toBe(true)
  expect(w.decide('h', 'confirm')).toBe(true)
  expect(w.decide('g', 'discard')).toBe(true)
  expect(w.canEditItems).toBe(true)
})

it('连续改判只移除各自冲突，待确认期间沿用完整确认时的范围和确认记录', async () => {
  const groups = [...copy.groups, { id: 'h', candidates: [{ item: common, sources: ['甲'] }] }]
  const items = [segment('x', 1, 2), segment('y', 3, 4), segment('z', 4, 5)]
  const confirmed = ['h', 'g']
  const { w } = await setup({ ...copy, groups, items, confirmed })
  expect(w.decide('g', 'reset')).toBe(true)
  expect(w.review?.editingBase?.items).toEqual(items.slice(1))
  expect(w.setRange(1, 5)).toBe(true)
  expect(w.decide('h', 'reset')).toBe(true)
  expect(w.review).toEqual({ confirmed: [], editingBase: { range, confirmed, items: [items[1]] } })
  expect(w.range).toEqual({ start: 1, end: 5 })
  expect(w.undo()).toBe(true)
  expect(w.review?.editingBase?.items).toEqual(items.slice(1))
  expect(w.redo()).toBe(true)
  expect(w.decide('g', 'discard')).toBe(true)
  expect(w.review?.editingBase?.items).toEqual([items[1]])
  expect(w.decide('h', 'discard')).toBe(true)
  expect(w.review?.editingBase).toBeUndefined()
})

it('候选越界仍不可采纳，重划到组外的原条目既不阻止改判也不会被舍弃', async () => {
  const { w } = await setup()
  expect(w.setRange(1, 6)).toBe(true)
  expect(w.groups[0].candidates[0].reason).toContain('超出裁判理由范围')
  expect(w.groups[0].candidates[0].reason).toContain(split[0].text)
  expect(w.groups[0].candidates.find(({ item }) => item.id === split[1].id)?.reason).toBe('')
  expect(w.undo()).toBe(true)
  expect(w.groups[0].candidates[0].reason).toBe('')
  expect(w.choose('g', 'a')).toBe(true)
  expect(w.decide('g', 'confirm')).toBe(true)
  expect(w.redraw('a', 3, 4)).toBe(true)
  expect(w.groups[0].modified).toEqual([])
  expect(w.decide('g', 'reopen')).toBe(true)
  expect(w.choose('g', 'a')).toBe(true)
  expect(w.choose('g', 'b')).toBe(true)
  expect(w.issues).toEqual([])
  expect(w.decide('g', 'discard')).toBe(true)
  expect(w.items.map((item) => item.text)).toEqual(['丁', common.text])
})

it('逐条取舍和全部舍弃可撤销，增改关联片段后分歧仍已确认，原提交不变', async () => {
  const { w } = await setup()
  expect(await w.submit()).toBe(false)
  expect(w.choose('g', 'a')).toBe(true)
  expect(w.choose('g', 'b')).toBe(true)
  expect(w.items.map((item) => item.text)).toEqual(['𠮷', '乙丙', '戊己'])
  expect(w.choose('g', 'c')).toBe(false)
  expect(w.choose('g', 'b')).toBe(true)
  expect(w.items.map((item) => item.id)).toEqual(['a', 'common'])
  w.undo()
  expect(w.items.map((item) => item.id)).toEqual(['a', 'b', 'common'])
  w.decide('g', 'confirm')
  expect(w.pending).toHaveLength(0)
  expect(w.decide('g', 'discard')).toBe(false)
  w.remove('b')
  expect(w.pending).toHaveLength(0)
  expect(w.groups[0].summary).toBe('已保留 1 条')
  w.undo()
  expect(w.pending).toHaveLength(0)
  expect(w.groups[0].summary).toBe('已保留 2 条')
  w.decide('g', 'reopen')
  expect(w.decide('g', 'discard')).toBe(true)
  expect(w.groups[0].summary).toBe('已舍弃')
  expect(w.items.map((item) => item.id)).toEqual(['common'])
  expect(w.undo()).toBe(true)
  expect(w.groups[0].confirmed).toBe(false)
  expect(w.groups[0].candidates.filter(({ selected }) => selected)).toHaveLength(2)
  expect(w.add(0, 2)).toBe(false)
  expect(w.redo()).toBe(true)
  expect(w.canEditItems).toBe(true)
  expect(w.groups[0].summary).toBe('已舍弃')
  expect(w.decide('g', 'reopen')).toBe(true)
  expect(w.choose('g', 'c')).toBe(true)
  expect(w.doc?.comparison?.submissions).toEqual(copy.submissions)
})

it('重新比对清空历史，定稿后不能修改、重置或撤回', async () => {
  const { w, fetch } = await setup()
  w.choose('g', 'a')
  fetch.mockResolvedValueOnce(Response.json({ ...copy, version: 2 }))
  expect(await w.reset()).toBe(true)
  expect(fetch.mock.calls.at(-1)?.[0]).toBe('/api/adjudications/one/reset')
  expect(w.canUndo).toBe(false)
  expect(w.review?.confirmed).toEqual([])
  w.decide('g', 'discard')
  w.undo()
  expect(w.decide('g', 'confirm')).toBe(false)
  w.redo()
  expect(w.pending).toEqual([])
  fetch.mockResolvedValueOnce(
    Response.json({ ...copy, version: 3, submitted: true, confirmed: ['g'] }),
  )
  expect(await w.submit()).toBe(true)
  expect(w.editable).toBe(false)
  expect(w.itemsReadOnly).toBe(true)
  expect(w.canEditItems).toBe(false)
  expect(fetch.mock.calls.at(-1)?.[0]).toBe('/api/adjudications/one/finalize')
  expect(w.groups[0].summary).toBe('已舍弃')
  expect(await w.reset()).toBe(false)
  expect(await w.withdraw()).toBe(false)
  expect(w.decide('g', 'reopen')).toBe(false)
  expect(w.remove(common.id)).toBe(false)
})
