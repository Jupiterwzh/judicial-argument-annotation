import { afterEach, expect, it, vi } from 'vitest'
import { useWorkbench } from './index'
import {
  asWorkbenchCopy,
  decisionSummary,
  rangeNoticeKey,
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
  confirmed: [],
  editingBase: null,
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

it('裁定决定随撤销重做和重新加载恢复，删除关联条目仅更新摘要', async () => {
  const groups = [...copy.groups, { id: 'h', candidates: [{ item: common, sources: ['甲'] }] }]
  const initial = { ...copy, groups, items: [whole], confirmed: ['h', 'g'] }
  const { w, fetch } = await setup(initial)
  expect(w.pending).toEqual([])
  expect(w.decisions.map((entry) => [entry.number, entry.kept.length])).toEqual([
    [1, 1],
    [2, 0],
  ])
  w.remove(whole.id)
  expect(w.pending).toEqual([])
  expect(w.decisions.map((entry) => entry.summary)).toEqual(['已舍弃', '已舍弃'])
  w.undo()
  expect(w.pending).toEqual([])
  w.redo()
  expect(w.decisions.map((entry) => entry.id)).toEqual(['g', 'h'])
  fetch.mockResolvedValueOnce(Response.json(initial))
  await w.reload()
  expect(w.decisions.map((entry) => entry.kept.length)).toEqual([1, 0])
  expect(w.decisions.map((entry) => entry.summary)).toEqual(['已采纳方案 B', '已舍弃'])
})

it('裁定自动保存回执丢失后暂停新写入，核实原请求只确认发出时的快照', async () => {
  const { w, fetch } = await setup()
  w.setRange(1, 6)
  fetch.mockRejectedValueOnce(new Error('offline'))
  const saving = w.autosave()
  expect(w.choose('g', ['b'])).toBe(true)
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

it('兼容旧版服务写入，范围分离时直接划选中间文字并保留旧草稿决定', async () => {
  const legacy = {
    ...copy,
    legacyCoverage: true,
    rangeConfirmed: false,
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
  expect(w.add(1, 4)).toBe(true)
  expect(w.items[0].text).toBe('乙丙丁')
  expect(w.undo()).toBe(true)
  expect(w.review?.confirmed).toEqual(['g', 'h'])
  fetch.mockResolvedValueOnce(Response.json({ ...legacy, legacyCoverage: false, version: 2 }))
  expect(await w.save()).toBe(true)
  expect(JSON.parse(String(fetch.mock.calls.at(-1)?.[1]?.body))).toEqual({
    version: 1,
    binding: 'v1',
    range,
    items: [common],
    rangeConfirmed: true,
    confirmed: ['g', 'h'],
  })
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
  expect(w.choose('g', ['a'])).toBe(false)
  expect(w.choose('g', ['a', 'b'])).toBe(false)
  expect(w.choose('g', ['b'])).toBe(true)
  expect(w.decide('g', true)).toBe(true)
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

it('共享条目不阻止补齐整组，取消采纳只移除该方案，撤销重做和改判同步更新可选状态', async () => {
  const [first, shared] = split
  const alternate = { ...first, id: 'd', labels: ['SM'] }
  const group = {
    id: 'g',
    candidates: [
      { item: first, sources: ['甲'] },
      { item: shared, sources: ['甲', '丙'] },
      { item: whole, sources: ['乙'] },
      { item: alternate, sources: ['丙'] },
    ],
  }
  const { w } = await setup({
    ...copy,
    groups: [group],
    submissions: [...copy.submissions, { source: '丙', range, items: [alternate, shared, common] }],
  })
  const other = [alternate, shared]
  expect(w.choose('g', ['b'])).toBe(true)
  expect(w.choice([whole]).reason).toContain(shared.text)
  expect(w.choice(split)).toMatchObject({ selected: false, reason: '', additions: [first] })
  expect(w.choice(other).reason).toBe('')
  expect(w.choose('g', ['a', 'b'])).toBe(true)
  expect(w.choice(split).selected).toBe(true)
  expect(w.choice(other).reason).toContain(first.text)
  expect(w.choice([alternate]).reason).toContain(first.text)
  expect(w.choose('g', ['d', 'b'])).toBe(false)
  expect(w.choose('g', ['a', 'b'])).toBe(true)
  expect(w.items.map((item) => item.id)).toEqual(['common'])
  expect(w.decide('g', true)).toBe(false)
  expect(w.choice(other).reason).toBe('')
  expect(w.undo()).toBe(true)
  expect(w.choice(split).selected).toBe(true)
  expect(w.redo()).toBe(true)
  expect(w.choose('g', ['d', 'b'])).toBe(true)
  expect(w.decide('g', true)).toBe(true)
  expect(w.decisions[0].summary).toBe('已采纳方案 C')
  expect(w.decide('g', false)).toBe(true)
  expect(w.choice(other).selected).toBe(true)
  expect(w.choose('g', ['d', 'b'])).toBe(true)
  expect(w.choice(split).reason).toBe('')
})

it('分歧期间仅可选取原件或调整范围，确认后立即解锁，撤销重做切换权限', async () => {
  const { w } = await setup()
  const expectReadOnly = () => {
    expect(w.resolving).toBe(true)
    expect(w.add(3, 4)).toBe(false)
    expect(w.remove(common.id)).toBe(false)
    expect(w.redraw(common.id, 4, 5)).toBe(false)
    expect(w.split(common.id, 5)).toBe(false)
    expect(w.setLabel(common.id, '')).toBe(false)
  }
  expectReadOnly()
  expect(w.dirty).toBe(false)
  expect(w.setRange(1, 6)).toBe(true)
  expect(w.choose('g', ['b'])).toBe(true)
  expectReadOnly()
  expect(w.remove('b')).toBe(false)
  expect(w.decide('g', true)).toBe(true)
  expect(w.resolving).toBe(false)
  expect(w.undo()).toBe(true)
  expectReadOnly()
  expect(w.redo()).toBe(true)
  expect(w.add(3, 4)).toBe(true)
  expect(w.setLabel(w.items[1].id, 'SF')).toBe(true)
  expect(w.redraw(common.id, 4, 5)).toBe(true)
  expect(w.split('b', 2)).toBe(true)
  expect(w.remove('b')).toBe(true)
  expect(w.resolving).toBe(false)
  expect(w.decisions[0].summary).toBe('自定义保留 1 条')
})

it('没有分歧时直接编辑，无须逐组确认', async () => {
  const { w } = await setup({ ...copy, groups: [] })
  expect(w.resolving).toBe(false)
  expect(w.add(0, 1)).toBe(true)
  expect(w.remove(common.id)).toBe(true)
})

it('旧服务未返回改判快照字段时仍可保存已有手改和改判进度', async () => {
  const oldCopy = { ...copy, editingBase: undefined }
  const { w, fetch } = await setup({ ...oldCopy, confirmed: ['g'] })
  expect(w.redraw(common.id, 4, 5)).toBe(true)
  expect(w.decide('g', false)).toBe(true)
  expect(w.review?.editingBase).toBeDefined()
  const items = [segment(common.id, 4, 5)]
  fetch.mockResolvedValueOnce(Response.json({ ...oldCopy, version: 2, items }))
  expect(await w.save()).toBe(true)
  expect(JSON.parse(String(fetch.mock.calls.at(-1)?.[1]?.body))).toEqual({
    version: 1,
    binding: copy.binding,
    range,
    items,
    confirmed: [],
  })
})

it('手改后改判保留快照，保存重载仍可直接确认，跨阶段撤销重做保留对应基准', async () => {
  const { w, fetch } = await setup({ ...copy, confirmed: ['g'] })
  expect(w.add(0, 2)).toBe(true)
  const custom = { id: w.items[0].id, start: 0, end: 2, labels: [], text: '𠮷乙' }
  const items = [custom, common]
  const editingBase = { range, items, confirmed: ['g'] }
  expect(w.decide('g', false)).toBe(true)
  expect(w.review?.editingBase).toEqual(editingBase)
  expect(w.setRange(0, 6)).toBe(true)
  expect(w.remove(custom.id)).toBe(false)
  expect(w.choice(split).reason).toContain('确认全部分歧')
  expect(w.choose('g', ['a', 'b'])).toBe(false)
  expect(w.undo()).toBe(true)
  expect(w.resolving).toBe(false)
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
  expect(w.decide('g', true)).toBe(true)
  expect(w.review?.editingBase).toBeUndefined()
  expect(w.remove(custom.id)).toBe(true)
  expect(w.decide('g', false)).toBe(true)
  expect(w.choose('g', ['a', 'b'])).toBe(true)
  expect(w.decide('g', true)).toBe(true)
  expect(w.decisions[0].summary).toBe('已采纳方案 A')
})

it('范围限制作用于实际候选条目，手动重标与原件重叠时阻止采纳，取消不删除额外条目', async () => {
  const { w } = await setup()
  expect(w.setRange(1, 6)).toBe(true)
  expect(w.choice(split).reason).toContain('超出裁判理由范围')
  expect(w.choice(split).reason).toContain(split[0].text)
  expect(w.choice([split[1]]).reason).toBe('')
  expect(w.undo()).toBe(true)
  expect(w.choice(split).reason).toBe('')
  expect(w.choose('g', [])).toBe(true)
  expect(w.decide('g', true)).toBe(true)
  expect(w.add(1, 2)).toBe(true)
  expect(w.decide('g', false)).toBe(true)
  const custom = w.items[0]
  expect(w.choice(split).reason).toContain(custom.text)
  expect(w.choose('g', ['a', 'b'])).toBe(false)
  expect(w.choose('g', ['a'])).toBe(true)
  expect(w.choose('g', ['a'])).toBe(true)
  expect(w.items.map((item) => item.id)).toEqual([custom.id, common.id])
  expect(w.decide('g', true)).toBe(true)
  expect(w.remove(custom.id)).toBe(true)
  expect(w.decide('g', false)).toBe(true)
  expect(w.choice(split).reason).toBe('')
  expect(w.choose('g', ['a'])).toBe(true)
  expect(w.decide('g', true)).toBe(true)
  expect(w.redraw('a', 3, 4)).toBe(true)
  expect(w.decide('g', false)).toBe(true)
  expect(w.choose('g', ['a', 'b'])).toBe(true)
  expect(w.issues).toEqual([])
  expect(w.choose('g', ['a', 'b'])).toBe(true)
  expect(w.items.map((item) => item.text)).toEqual(['丁', common.text])
})

it('整组采纳和逐条取舍可撤销，增改关联片段后分歧仍已确认，原提交不变', async () => {
  const { w } = await setup()
  expect(await w.submit()).toBe(false)
  expect(w.choose('g', ['a', 'c'])).toBe(false)
  expect(w.choose('g', ['a', 'b'])).toBe(true)
  expect(w.items.map((item) => item.text)).toEqual(['𠮷', '乙丙', '戊己'])
  expect(w.choose('g', ['c'])).toBe(false)
  expect(w.choose('g', ['b'])).toBe(true)
  expect(w.items.map((item) => item.id)).toEqual(['a', 'common'])
  w.undo()
  expect(w.items.map((item) => item.id)).toEqual(['a', 'b', 'common'])
  w.decide('g', true)
  expect(w.pending).toHaveLength(0)
  expect(w.choose('g', [])).toBe(false)
  w.remove('b')
  expect(w.pending).toHaveLength(0)
  expect(w.decisions[0].summary).toBe('自定义保留 1 条')
  w.undo()
  expect(w.pending).toHaveLength(0)
  expect(w.decisions[0].summary).toBe('已采纳方案 A')
  w.decide('g', false)
  w.choose('g', [])
  expect(w.add(0, 2)).toBe(false)
  expect(w.choose('g', ['c'])).toBe(true)
  expect(w.doc?.comparison?.submissions).toEqual(copy.submissions)
})

it('重新比对清空历史，定稿后不能修改、重置或撤回', async () => {
  const { w, fetch } = await setup()
  w.choose('g', ['a'])
  fetch.mockResolvedValueOnce(Response.json({ ...copy, version: 2 }))
  expect(await w.reset()).toBe(true)
  expect(fetch.mock.calls.at(-1)?.[0]).toBe('/api/adjudications/one/reset')
  expect(w.canUndo).toBe(false)
  expect(w.review?.confirmed).toEqual([])
  w.choose('g', [])
  w.undo()
  expect(w.decide('g', true)).toBe(false)
  w.redo()
  w.decide('g', true)
  fetch.mockResolvedValueOnce(
    Response.json({ ...copy, version: 3, submitted: true, confirmed: ['g'] }),
  )
  expect(await w.submit()).toBe(true)
  expect(fetch.mock.calls.at(-1)?.[0]).toBe('/api/adjudications/one/finalize')
  expect(w.decisions[0].summary).toBe('已舍弃')
  expect(await w.reset()).toBe(false)
  expect(await w.withdraw()).toBe(false)
  expect(w.decide('g', false)).toBe(false)
  expect(w.remove(common.id)).toBe(false)
})
