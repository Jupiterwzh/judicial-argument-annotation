import { afterEach, expect, it, vi } from 'vitest'
import {
  expression,
  reading,
  relationApi,
  type Ref,
  type RelationCopy,
  type RelationType,
  type Row,
} from './relations'
import { useRelations } from './useRelations'
import { describe, sourceSegments } from './annotations'

it('切换关系原文全文时仅在裁判理由两侧补入上下文，保留命题位置', () => {
  const text = '𠮷甲乙丙丁'
  const range = { start: 1, end: 4 }
  const items = describe([{ id: 'P1', start: 2, end: 3, labels: [], text: '乙' }], [])
  const excerpt = sourceSegments(text, range, items, false)
  expect(excerpt.map((part) => part.text).join('')).toBe('甲乙丙')
  expect(excerpt[1]).toMatchObject({ start: 2, item: items[0] })
  expect(sourceSegments(text, range, items, true)).toEqual([
    { start: 0, text: '𠮷', outside: true },
    ...excerpt,
    { start: 4, text: '丁', outside: true },
  ])
})

const a: Ref = { kind: 'P', id: 'P1' }
const b: Ref = { kind: 'P', id: 'P2' }
const inner: Row = { id: 'R1', type: 'X', args: [a, b] }
const outer: Row = { id: 'R2', type: 'Y', args: [{ kind: 'R', id: 'R1' }, b] }
const copy: RelationCopy = {
  title: '案件',
  id: 'test',
  text: '甲乙',
  range: { start: 0, end: 2 },
  items: [],
  labels: [],
  version: 2,
  binding: 'baseline',
  guideVersion: 'guide',
  labelVersion: 'labels',
  rows: [inner, outer],
  roles: { P2: '结论' },
  nextNumber: 3,
  submitted: false,
  canWithdraw: false,
  types: ['X', 'Y'].map((code) => ({
    code,
    name: code,
    description: '',
    min: 2,
    max: code === 'X' ? null : 2,
    ordered: code === 'Y',
    symbol: 'joint',
    reading: 'generic',
    slots: [{ name: '成员', proposition: true, individual: null, relations: [] }],
  })),
}
const empty = { rows: [], roles: {}, cascaded: ['R2'], review: [] }
const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

async function setup(document = copy) {
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json(document))
    .mockImplementation(async (url) =>
      Response.json(String(url).endsWith('preview') ? empty : [a, b]),
    )
  vi.stubGlobal('fetch', fetch)
  const w = useRelations()
  await w.load(copy.id)
  return { w, fetch }
}

afterEach(() => vi.unstubAllGlobals())

const second = { ...copy, id: 'second', title: '另一案件', rows: [], roles: {}, nextNumber: 1 }

async function setupDocuments(preferredId?: string) {
  const documents = [copy, second].map(({ id, title, submitted }) => ({ id, title, submitted }))
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json(documents))
    .mockImplementation(async (url) =>
      Response.json(String(url).endsWith('/second') ? second : copy),
    )
  vi.stubGlobal('fetch', fetch)
  const w = useRelations(preferredId)
  await w.load()
  return { w, fetch }
}

it.each([
  ['second', 'second'],
  ['removed', 'test'],
])('上次打开 %s 时，只请求本次分配中的 %s', async (preferred, id) => {
  const { w, fetch } = await setupDocuments(preferred)
  expect(w.doc?.id).toBe(id)
  expect(fetch.mock.calls.map(([url]) => url)).toEqual(['/api/relations', '/api/relations/' + id])
})

it('切换先保存已确认的关系，再加载目标并重置选择、历史和编号', async () => {
  const { w, fetch } = await setupDocuments()
  fetch.mockResolvedValueOnce(Response.json(empty))
  w.start('delete', [], inner)
  await tick()
  await w.open(second.id)
  expect(w.edit).toBeDefined()
  expect(fetch).toHaveBeenCalledTimes(3)
  w.apply()
  w.select(a)
  w.setTool('pan')
  fetch.mockResolvedValueOnce(Response.json({ ...copy, ...empty, version: 3 }))
  const switching = w.open(second.id)
  await w.open(second.id)
  await switching
  expect(fetch.mock.calls.slice(3).map(([url]) => url)).toEqual([
    '/api/relations/test/draft',
    '/api/relations/second',
  ])
  expect(JSON.parse(String(fetch.mock.calls[3][1]?.body))).toMatchObject({
    rows: [],
    nextNumber: 3,
  })
  expect(w.doc?.id).toBe(second.id)
  expect(w.table).toEqual({ rows: [], roles: {}, nextNumber: 1 })
  expect(w.selection).toEqual([])
  expect(w.tool).toBe('select')
  expect(w.canUndo || w.canRedo || w.dirty).toBe(false)
})

it('切换保存失败或保存期间发生撤销时，保留当前文书和未保存的版本', async () => {
  const { w, fetch } = await setupDocuments()
  fetch.mockResolvedValueOnce(Response.json(empty))
  w.start('delete', [], inner)
  await tick()
  w.apply()
  fetch.mockResolvedValueOnce(Response.json({ message: '校验未通过' }, { status: 422 }))
  await w.open(second.id)
  expect(w.error).toBe('校验未通过')
  expect(w.doc?.id).toBe(copy.id)
  expect(w.dirty).toBe(true)
  fetch.mockResolvedValueOnce(Response.json({ ...copy, ...empty, version: 3 }))
  const switching = w.open(second.id)
  w.undo()
  await switching
  expect(w.doc?.version).toBe(3)
  expect(w.table.rows).toEqual(copy.rows)
  expect(w.dirty).toBe(true)
  expect(fetch).toHaveBeenCalledTimes(5)
})

it('提交后可直接切换，列表同步已提交状态和重新加载的结果', async () => {
  const { w, fetch } = await setupDocuments()
  fetch.mockResolvedValueOnce(Response.json({ ...copy, submitted: true }))
  await w.write('submit')
  expect(w.locked).toBe(true)
  await w.open(second.id)
  expect(w.doc?.id).toBe(second.id)
  expect(w.documents.map((item) => item.submitted)).toEqual([true, false])
  await w.open(copy.id)
  expect(w.documents[0].submitted).toBe(false)
  expect(fetch).toHaveBeenCalledTimes(5)
})

it('目标文书失去权限时从列表移除，当前文书仍可编辑', async () => {
  const { w, fetch } = await setupDocuments()
  fetch.mockResolvedValueOnce(Response.json({ message: '不可访问' }, { status: 403 }))
  await w.open(second.id)
  expect(w.doc?.id).toBe(copy.id)
  expect(w.documents.map((item) => item.id)).toEqual([copy.id])
  expect(w.error).toBe('不可访问')
  expect(w.locked).toBe(false)
})

it('上一份文书迟到的权限错误不能影响已经切换的文书', async () => {
  const { w, fetch } = await setupDocuments()
  let resolve!: (response: Response) => void
  fetch.mockImplementationOnce(
    () =>
      new Promise((done) => {
        resolve = done
      }),
  )
  w.start('delete', [], inner)
  w.cancel()
  await w.open(second.id)
  resolve(Response.json({ message: '不可访问' }, { status: 403 }))
  await tick()
  expect(w.doc?.id).toBe(second.id)
  expect(w.error).toBe('')
})

it('旧实例加载和保存返回的关系仍按原约定解释，新实例可显式改用通用读法', async () => {
  const legacy = { ...copy, types: copy.types.map(({ reading: _, ...type }) => type) }
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json(legacy)),
  )
  const loaded = await relationApi.load(copy.id)
  const saved = await relationApi.prepare(loaded, 'draft', loaded.rows, loaded.nextNumber)()
  for (const doc of [loaded, saved]) {
    expect(reading(inner, doc.rows, doc.types)).toBe('P1 和 P2 共同成立，缺一不可')
  }
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json(copy)),
  )
  const current = await relationApi.load(copy.id)
  expect(reading(inner, current.rows, current.types)).toBe('X（成员 P1、P2）')
})

it('相同图示可独立指定各层读法，反对支持关系与反对结论的含义不同', () => {
  const types: RelationType[] = [
    { ...copy.types[0], code: 'X', reading: 'joint' },
    { ...copy.types[1], code: 'Y', reading: 'match' },
    { ...copy.types[1], code: 'Z', reading: 'support' },
    { ...copy.types[1], code: 'W', reading: 'attack' },
  ]
  const match: Row = { ...outer, args: [outer.args[0], { kind: 'P', id: 'P3' }] }
  const support: Row = {
    id: 'R3',
    type: 'Z',
    args: [
      { kind: 'R', id: 'R2' },
      { kind: 'P', id: 'P4' },
    ],
  }
  const attack: Row = {
    id: 'R4',
    type: 'W',
    args: [
      { kind: 'P', id: 'P5' },
      { kind: 'R', id: 'R3' },
    ],
  }
  const rows = [inner, match, support, attack]
  expect(reading(support, rows, types)).toBe('P1 和 P2 共同匹配 P3，匹配结果支持 P4')
  expect(reading(attack, rows, types)).toBe(
    'P5 质疑「P1 和 P2 共同匹配 P3，匹配结果支持 P4」这条支持关系',
  )
  expect(reading({ ...attack, args: [attack.args[0], support.args[1]] }, rows, types)).toBe(
    'P5 反对 P4',
  )
})

it('自定义读法优先使用模板，缺省时保留名称、槽位和全部嵌套参数', () => {
  const slot = copy.types[0].slots[0]
  const group = { ...copy.types[0], name: '并列' }
  const edge = {
    ...copy.types[1],
    name: '举例',
    slots: [
      { ...slot, name: '例子' },
      { ...slot, name: '对象' },
    ],
  }
  const members = { ...inner, args: [a, b, c] }
  const rows = [members, outer]
  expect(reading(outer, rows, [group, edge])).toBe(
    '举例（例子 R1「并列（成员 P1、P2、P3）」，对象 P2）',
  )
  expect(
    reading(outer, rows, [
      { ...group, reading: 'joint', template: '{args} 构成{name}' },
      { ...edge, reading: 'support', template: '{1} 以 {0} 为例' },
    ]),
  ).toBe('P2 以 R1「P1、P2、P3 构成并列」 为例')
})

function matchingCopy(): RelationCopy {
  const slot = { name: '成员', proposition: true, individual: null, relations: [] }
  const common = { ...copy.types[1], slots: [slot] }
  return {
    ...copy,
    items: [a, b].map(({ id }, i) => ({
      id,
      start: i,
      end: i + 1,
      text: copy.text[i],
      labels: [id],
    })),
    labels: [a, b].map(({ id }, i) => ({
      code: id,
      name: id,
      description: '',
      parent: null,
      terminal: true,
      proposition: true,
      individual: !i,
      normative: false,
    })),
    types: [
      {
        ...common,
        code: 'pair',
        slots: [
          { ...slot, individual: true, relations: ['X'] },
          { ...slot, individual: false },
        ],
      },
      { ...common, code: 'group', homogeneous: true, slots: [{ ...slot, relations: ['Y'] }] },
      { ...common, code: 'object', slots: [slot, { ...slot, relations: ['Y'] }] },
    ],
  }
}

const joint: Ref = { kind: 'R', id: inner.id }
const match: Ref = { kind: 'R', id: outer.id }
const identity: Ref = { kind: 'R', id: 'R3' }
const c: Ref = { kind: 'P', id: 'P3' }

function sharedCopy(): RelationCopy {
  const doc = matchingCopy()
  const type = doc.types[1]
  const slot = { ...type.slots[0], relations: [] }
  doc.items.push({ id: c.id, start: 2, end: 3, text: '丙', labels: [a.id] })
  doc.rows = [...doc.rows, { id: identity.id, type: 'same', args: [a, b] }]
  return {
    ...doc,
    text: '甲乙丙',
    range: { start: 0, end: 3 },
    nextNumber: 4,
    types: [
      {
        ...type,
        symbol: 'support',
        code: 'reason',
        homogeneous: false,
        ordered: true,
        slots: [{ ...slot, relations: ['X', 'Y'] }, slot],
      },
      { ...type, symbol: 'joint', code: 'X', ordered: false },
      { ...type, symbol: 'identity', code: 'same', ordered: false, slots: [slot] },
      { ...doc.types[0], code: 'Y', symbol: 'match' },
    ],
  }
}

it('按落点引用合框中的命题，调向后可点选参数重新选取', async () => {
  const { w, fetch } = await setup(sharedCopy())
  w.connect(c, b)
  expect(w.edit?.partial.args).toEqual([c, b])
  expect(w.endpointChoices.flat()).toEqual([])
  w.setArgs([b, c])
  await tick()
  expect(w.preview).toBeDefined()
  w.targetPosition(0)
  w.pick(a)
  expect(w.preview).toBeUndefined()
  expect(w.edit?.partial.args).toEqual([a, c])
  expect(JSON.parse(String(fetch.mock.calls.at(-1)![1]?.body)).edit.row.args).toEqual([a, c])
})

it('绑定版本允许时仍能从列表引用同一关系', async () => {
  const doc = sharedCopy()
  doc.types[0].slots[0].relations.push('same')
  const { w } = await setup(doc)
  w.start('add', [identity, c])
  expect(w.edit?.partial.args).toEqual([identity, c])
})

it('按住 Shift 多选合框命题后手动新建，只引用选中的编号', async () => {
  const doc = sharedCopy()
  const d: Ref = { kind: 'P', id: 'P4' }
  doc.items.push({ ...doc.items[0], id: d.id, start: 3, end: 4 })
  doc.rows.push({ id: 'R4', type: 'same', args: [d, b] })
  doc.nextNumber++
  const { w } = await setup(doc)
  w.pick(c)
  w.pick(d, true)
  expect(w.edit).toBeUndefined()
  w.createSelection()
  expect(w.edit?.partial.args).toEqual([c, d])
  expect(w.endpointChoices.flat()).toEqual([])
})

it('共用符号存在多个可行引用时保留空位，明确选取后才请求完整预览', async () => {
  const { w, fetch } = await setup(sharedCopy())
  w.connect(c, joint, { to: [joint, match] })
  await tick()
  expect(w.edit?.partial.args).toEqual([null, c])
  expect(w.choices).toEqual([joint, match])
  expect(fetch.mock.calls.some(([url]) => String(url).endsWith('preview'))).toBe(false)
  w.apply()
  expect(w.dirty).toBe(false)
  w.targetPosition(1)
  w.pick(a)
  expect(w.edit?.partial.args).toEqual([null, a])
  expect(w.choices).toEqual([joint, match])
  w.chooseEndpoint(0, match)
  expect(w.edit?.partial.args).toEqual([match, a])
  await tick()
  expect(w.preview).toBeDefined()
})

it('跨类型筛选引用，不能只按首个类型擅自选定共用符号的对象', async () => {
  const doc = sharedCopy()
  const support = doc.types[0]
  support.slots[0].relations = ['X']
  doc.types.push({
    ...support,
    code: 'other',
    slots: [support.slots[1], { ...support.slots[0], relations: ['Y'] }],
  })
  const { w } = await setup(doc)
  w.connect(joint, c, { from: [joint, match] })
  expect(w.alternatives.map((t) => t.code)).toEqual(['reason', 'other'])
  expect(w.edit?.partial.args).toEqual([null, c])
  w.pick(match)
  expect(w.edit?.partial).toMatchObject({ type: 'other', args: [c, match] })
  w.cancel()
  w.connect(joint, c, { from: [joint, match] })
  w.changeType('other')
  expect(w.edit?.partial).toMatchObject({ type: 'other', args: [c, match] })
})

it('联立两端后只剩唯一合法配对就直接预填，无可用配对则忽略', async () => {
  const doc = sharedCopy()
  const other: Ref = { kind: 'R', id: 'R4' }
  doc.rows.push({ ...outer, id: other.id })
  doc.nextNumber++
  const { w, fetch } = await setup(doc)
  w.connect(joint, identity, { from: [joint, match], to: [identity, other] })
  expect(w.edit?.partial).toMatchObject({ type: 'X', args: [match, other] })
  w.cancel()
  fetch.mockClear()
  w.connect(joint, identity, { from: [joint, match] })
  expect(w.edit).toBeUndefined()
  expect(fetch).not.toHaveBeenCalled()
})

it('选择工具优先保持顺序，切换为匹配后按参数约束换位', async () => {
  const { w } = await setup({ ...matchingCopy(), rows: [] })
  w.pick(b)
  expect(w.edit).toBeUndefined()
  w.pick(a, true)
  expect(w.selection).toEqual([b, a])
  w.createSelection()
  expect(w.edit?.partial).toMatchObject({ type: 'group', args: [b, a] })
  w.changeType('pair')
  expect(w.edit?.partial).toMatchObject({ type: 'pair', args: [a, b] })
  w.changeType('group')
  expect(w.edit?.partial.args).toEqual([a, b])
  w.cancel()
  expect(w.selection).toEqual([b, a])
})

it('连接点要求当前图有合法落点，允许从第二参数发起，按绑定规则排除不可引用的关系', async () => {
  const { w } = await setup(matchingCopy())
  const parts = [[a], [b], [joint], [match]]
  expect(w.ports(parts)).toEqual(new Set([a.id, b.id, match.id]))
  expect(parts.filter((to) => w.canConnect([a], to))).toEqual([[match]])
  expect(w.ports([[a], [b], [joint]])).toEqual(new Set())
  expect(w.canConnect([match], [a])).toBe(true)
  w.connect(match, a)
  expect(w.edit?.partial).toMatchObject({ type: 'object', args: [a, match] })
  w.cancel()
  w.select(match)
  w.pick(a, true)
  expect(w.creationTypes.map((type) => type.code)).toEqual(['object'])
})

it('共用符号跳过同址的引用，其他引用仍能直接连线', async () => {
  const { w } = await setup(sharedCopy())
  expect(w.canConnect([joint], [b])).toBe(false)
  expect(w.canConnect([b], [joint, match])).toBe(true)
  expect(w.canConnect([joint, match], [b])).toBe(true)
  expect(w.ports([[joint, match], [b]])).toEqual(new Set([match.id, b.id]))
  w.connect(joint, b, { from: [joint, match] })
  expect(w.edit?.partial.args).toEqual([match, b])
  expect(w.endpointChoices[0]).toEqual([match])
})

it('同址的两命题仅定位，不打开编辑，不把已占用的参数对作为候选', async () => {
  const { w, fetch } = await setup({ ...matchingCopy(), rows: [inner] })
  expect(w.canConnect([a], [b])).toBe(false)
  expect(w.canConnect([b], [a])).toBe(false)
  w.pick(b)
  w.pick(a)
  expect(w.selected).toEqual(a)
  w.pick(b, true)
  expect(w.creationTypes).toEqual([])
  w.start('add')
  expect(w.edit).toBeUndefined()
  expect(fetch).toHaveBeenCalledTimes(1)
})

it('指定多元类型仍可补充第三个成员，已占二元位置不请求冲突预览', async () => {
  const doc = sharedCopy()
  const jointType = { ...doc.types[1], max: null }
  const { w, fetch } = await setup({ ...doc, types: [doc.types[0], jointType], rows: [inner] })
  w.start('add', [a], undefined, 'reason')
  expect(w.choices).not.toContainEqual(b)
  await tick()
  expect(w.choices).not.toContainEqual(b)
  w.changeType('X')
  w.pick(b)
  expect(w.edit?.partial.args).toEqual([a, b, null])
  expect(w.alternatives.map((t) => t.code)).toEqual(['X'])
  expect(w.choices).toEqual([c])
  expect(fetch.mock.calls.some(([url]) => String(url).endsWith('preview'))).toBe(false)
  w.pick(c)
  expect(w.edit?.partial.args).toEqual([a, b, c])
  expect(w.canAppend(w.edit!.partial)).toBe(false)
  expect(fetch.mock.calls.at(-1)![0]).toMatch(/preview$/)
  w.setArgs(w.withoutArgument(2)!)
  expect(w.edit?.partial.args).toEqual([a, b, null])
  expect(w.withoutArgument(2)).toBeUndefined()
  expect(w.withoutArgument(0)).toEqual([b, null])
  expect(fetch.mock.calls.at(-1)![0]).toMatch(/candidates$/)
})

it('修改时保留原关系自身的位置，排除与其他关系同址的替换项', async () => {
  const doc = sharedCopy()
  const { w } = await setup({ ...doc, rows: [inner, { ...outer, type: 'reason', args: [c, b] }] })
  w.start('replace', [], inner)
  expect(w.alternatives.map((t) => t.code)).toContain('reason')
  w.targetPosition(0)
  expect(w.choices).toEqual([a])
  w.pick(c)
  expect(w.edit?.partial.args).toEqual([a, b])
})

it('修改组合须满足每个引用槽，缺位时也只允许能补全的类型和成员', async () => {
  const doc = sharedCopy()
  doc.types[1].max = null
  const group = { ...inner, args: [a, c] }
  const support = { id: 'R3', type: 'reason', args: [joint, a] }
  const { w } = await setup({ ...doc, rows: [group, outer, support] })
  expect(w.canAppend(group)).toBe(false)
  w.start('replace', [], group)
  expect(w.alternatives.map((t) => t.code)).toEqual(['X'])
  w.changeType('same')
  expect(w.type?.code).toBe('X')
  w.setArgs([a, null])
  expect(w.alternatives.map((t) => t.code)).toEqual(['X'])
  expect(w.choices).toEqual([c])
  w.pick(b)
  expect(w.edit?.partial.args).toEqual([a, null])
})

it('未修改和恢复无序成员时不预览，合法换型仍预览上层影响', async () => {
  const doc = sharedCopy()
  const { w, fetch } = await setup({ ...doc, rows: [inner, { ...outer, type: 'reason' }] })
  const previews = () => fetch.mock.calls.filter(([url]) => String(url).endsWith('preview'))
  w.start('replace', [], inner)
  await tick()
  expect(previews()).toHaveLength(0)
  expect(w.alternatives.map((t) => t.code)).toEqual(['X', 'Y'])
  w.changeType('Y')
  await tick()
  expect(previews()).toHaveLength(1)
  w.changeType('X')
  w.setArgs([b, a])
  await tick()
  expect(previews()).toHaveLength(1)
  expect(w.preview).toBeUndefined()
  w.apply()
  expect(w.dirty).toBe(false)
})

it('有向关系调换方向仍触发修改预览', async () => {
  const row = { ...inner, type: 'reason' }
  const { w, fetch } = await setup({ ...sharedCopy(), rows: [row] })
  w.start('replace', [], row)
  w.setArgs([b, a])
  expect(fetch.mock.calls.at(-1)![0]).toMatch(/preview$/)
})

it('推断外层目标位置，排除混合成员与含一般判断的组合，替换时拒绝重复项', async () => {
  const { w } = await setup(matchingCopy())
  const target: Ref = { kind: 'R', id: outer.id }
  w.select({ kind: 'R', id: inner.id })
  w.pick(b, true)
  expect(w.creationTypes).toEqual([])
  w.start('add', [target])
  w.pick(a)
  expect(w.edit?.partial).toMatchObject({ type: 'object', args: [a, target] })
  expect(w.alternatives.map((t) => t.code)).toEqual(['object'])
  w.targetPosition(0)
  w.pick(target)
  expect(w.choices).not.toContainEqual(target)
  expect(w.edit?.partial.args).toEqual([a, target])
  expect(w.position).toBe(0)
  w.pick(b)
  expect(w.edit?.partial.args).toEqual([b, target])
  expect(w.position).toBe(-1)
})

it('已选关系可从指定外层类型直接填入目标，候选和选取保持同一位置', async () => {
  const { w } = await setup(matchingCopy())
  const target: Ref = { kind: 'R', id: outer.id }
  w.start('add', [target], undefined, 'object')
  expect(w.edit?.partial.args).toEqual([null, target])
  expect(w.position).toBe(0)
  await tick()
  expect(w.choices).toEqual([a, b])
  w.pick(a)
  expect(w.edit?.partial.args).toEqual([a, target])
  expect(w.related).toEqual(new Set(['P1', 'P2', 'R1', 'R2']))
})

it('按规范调整参数数量，保留空位并按位置查询，嵌套显示依照引用层级', async () => {
  const { w, fetch } = await setup({ ...copy, items: sharedCopy().items, rows: [] })
  expect(expression(outer, copy.rows)).toBe('Y(X(P1,P2),P2)')
  w.start('add')
  w.setArgs([a, b, null])
  expect(JSON.parse(String(fetch.mock.calls.at(-1)![1]?.body))).toMatchObject({
    position: 2,
    partial: { id: 'R3', type: 'X', args: [a, b, null] },
    rows: [],
  })
  expect(w.write('submit')).toBe(false)
  w.changeType('Y')
  expect(w.edit!.partial.args).toEqual([a, b])
  w.cancel()
  await tick()
  expect(w.preview).toBeUndefined()
  expect(w.candidates).toEqual([])
})

it('嵌套支持的两次候选查询与预览同时断网只提示一次，重新校验沿用原输入', async () => {
  const doc = sharedCopy()
  const { w, fetch } = await setup(doc)
  fetch.mockClear()
  for (let i = 0; i < 3; i++) fetch.mockRejectedValueOnce(new TypeError('Failed to fetch'))
  w.start('add', [joint, c], undefined, 'reason')
  await tick()
  const row = { id: 'R4', type: 'reason', args: [joint, c] }
  expect(fetch.mock.calls.map(([, init]) => JSON.parse(String(init?.body)))).toMatchObject([
    { partial: row, position: 0 },
    { partial: row, position: 1 },
    { edit: { action: 'add', row } },
  ])
  expect(w.diagnostics).toEqual([{ message: '请求未完成，请检查连接后重试。' }])
  expect(w.write('submit')).toBe(false)
  fetch.mockImplementation(async (url) =>
    Response.json(
      String(url).endsWith('preview') ? { ...empty, rows: [...doc.rows, row], cascaded: [] } : [],
    ),
  )
  w.refresh()
  await tick()
  expect(w.diagnostics).toEqual([])
  expect(w.edit?.partial).toEqual(row)
  expect(w.graphPreview).toEqual({ id: row.id, rows: [...doc.rows, row] })
  expect(w.table.rows).toEqual(doc.rows)
  w.apply()
  expect(w.graphPreview).toBeUndefined()
  expect(w.table.rows.at(-1)).toEqual(row)
})

it('候选诊断按位置和内容去重，预览成功仍禁止应用', async () => {
  const { w, fetch } = await setup(sharedCopy())
  for (const itemId of ['R1', 'R2']) {
    fetch.mockResolvedValueOnce(
      Response.json(
        {
          issues: [
            { itemId, message: '同址冲突' },
            { itemId: 'R1', message: '重复关系' },
          ],
        },
        { status: 422 },
      ),
    )
  }
  w.start('add', [joint, c], undefined, 'reason')
  await tick()
  expect(w.diagnostics).toEqual([
    { id: 'R1', message: '同址冲突' },
    { id: 'R1', message: '重复关系' },
    { id: 'R2', message: '同址冲突' },
  ])
  expect(w.preview).toBeDefined()
  expect(w.graphPreview).toBeUndefined()
  w.apply()
  expect(w.dirty).toBe(false)
})

it('区分超时和无法解析的响应，重试后忽略上轮迟到的网络错误', async () => {
  const { w, fetch } = await setup(sharedCopy())
  let reject!: (error: Error) => void
  fetch
    .mockRejectedValueOnce(new DOMException('timeout', 'TimeoutError'))
    .mockResolvedValueOnce(new Response('<html>'))
    .mockImplementationOnce(
      () =>
        new Promise((_, fail) => {
          reject = fail
        }),
    )
  w.start('add', [joint, c], undefined, 'reason')
  await tick()
  expect(w.diagnostics.map((d) => d.message)).toEqual([
    '请求超时，请稍后重试。',
    '无法解析服务器响应，请稍后重试。',
  ])
  w.refresh()
  await tick()
  reject(new TypeError('Failed to fetch'))
  await tick()
  expect(w.diagnostics).toEqual([])
  expect(w.preview).toBeDefined()
})

it('删除非选中行仅预览目标一次，无额外影响时直接生效，保留选中行并可撤销', async () => {
  const { w, fetch } = await setup()
  w.select({ kind: 'R', id: inner.id })
  fetch.mockResolvedValueOnce(Response.json({ ...empty, rows: [inner], cascaded: [] }))
  w.start('delete', [], outer)
  w.start('delete', [], inner)
  expect(w.write('draft')).toBe(false)
  expect(w.table.rows).toEqual(copy.rows)
  await tick()
  expect(fetch).toHaveBeenCalledTimes(2)
  expect(JSON.parse(String(fetch.mock.calls[1][1]?.body)).edit).toEqual({
    action: 'delete',
    id: outer.id,
  })
  expect(w.edit).toBeUndefined()
  expect(w.selected?.id).toBe(inner.id)
  expect(w.table.rows).toEqual([inner])
  w.undo()
  expect(w.table.rows).toEqual(copy.rows)
  expect(w.canUndo).toBe(false)
})

it('仅有待复核关系时仍须确认，取消后旧预览不可应用', async () => {
  const { w, fetch } = await setup()
  fetch.mockResolvedValueOnce(
    Response.json({
      ...empty,
      rows: [{ ...outer, args: [a, b] }],
      cascaded: [],
      review: [outer.id],
    }),
  )
  w.start('delete', [], inner)
  await tick()
  expect(w.preview?.review).toEqual([outer.id])
  expect(w.table.rows).toEqual(copy.rows)
  w.cancel()
  w.apply()
  expect(w.table.rows).toEqual(copy.rows)
  expect(w.dirty).toBe(false)
})

it('改选后迟到的无影响预览不再触发删除', async () => {
  const { w, fetch } = await setup()
  fetch.mockResolvedValueOnce(Response.json({ ...empty, rows: [inner], cascaded: [] }))
  w.start('delete', [], outer)
  w.pick(a)
  await tick()
  expect(w.selected).toEqual(a)
  expect(w.table.rows).toEqual(copy.rows)
  expect(w.edit).toBeUndefined()
})

it('删除预览失败时保留原图与冲突位置，关闭提示不重试删除', async () => {
  const { w, fetch } = await setup()
  fetch.mockResolvedValueOnce(
    Response.json(
      { message: '关系冲突', issues: [{ itemId: inner.id, message: '同址冲突' }] },
      { status: 422 },
    ),
  )
  w.start('delete', [], outer)
  await tick()
  expect(w.error).toContain('关系冲突')
  expect(w.diagnostics).toEqual([{ id: inner.id, message: '同址冲突' }])
  w.refresh()
  expect(w.edit).toBeUndefined()
  expect(w.table.rows).toEqual(copy.rows)
  expect(fetch).toHaveBeenCalledTimes(2)
})

it('已提交时不请求删除预览', async () => {
  const { w, fetch } = await setup({ ...copy, submitted: true })
  w.start('delete', [], outer)
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(w.edit).toBeUndefined()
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
    binding: copy.binding,
    version: 2,
    rows: copy.rows,
    nextNumber: 3,
  })
  await writing
  expect(JSON.parse(String(fetch.mock.calls.at(-1)![1]?.body))).toMatchObject({
    version: 3,
    partial: { args: [b, null] },
  })
  expect(w.write('submit')).toBe(false)
})

it('超时冻结写入，复用原键与原文，发现其他设备已更新时阻止覆盖', async () => {
  const { w, fetch } = await setup()
  fetch.mockRejectedValueOnce(new Error('offline'))
  await w.write('draft')
  expect(w.write('submit')).toBe(false)
  fetch
    .mockResolvedValueOnce(Response.json({ ...copy, version: 3 }))
    .mockResolvedValueOnce(Response.json({ ...copy, version: 4 }))
  await w.retry()
  const [, first, retry] = fetch.mock.calls
  expect(retry[1]?.body).toBe(first[1]?.body)
  expect(retry[1]?.headers).toEqual(first[1]?.headers)
  expect(w.conflict).toBe(true)
  expect(w.write('draft')).toBe(false)
})

it.each([403, 409])('迟到的 %i 响应使同一打开实例的后续预览失效', async (status) => {
  const { w, fetch } = await setup()
  let resolve!: (response: Response) => void
  fetch.mockImplementationOnce(
    () =>
      new Promise((done) => {
        resolve = done
      }),
  )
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
    expect(w.edit).toBeUndefined()
    expect(w.conflict).toBe(true)
  }
})

it('选择工具单击替换，Shift 跨命题和关系切换，清空后不能新建', async () => {
  const { w } = await setup(sharedCopy())
  w.pick(a)
  w.pick(c)
  expect(w.selection).toEqual([c])
  w.pick(match, true)
  expect(w.active).toBeUndefined()
  expect(w.selection).toEqual([c, match])
  expect(w.creationTypes.map((t) => t.code)).toEqual(['reason'])
  w.pick(c, true)
  expect(w.active?.id).toBe(match.id)
  w.select(null)
  w.createSelection()
  expect(w.edit).toBeUndefined()
})

it('快速新建限制起点，继承有序选择，无后续自动打开，取消恢复，确认后继续', async () => {
  const doc = matchingCopy()
  const { w } = await setup({ ...doc, types: [doc.types[0]], rows: [] })
  w.pick(b)
  w.setTool('quick')
  expect(w.selection).toEqual([])
  expect(w.choices).toEqual([a])
  w.pick(b)
  expect(w.selection).toEqual([])
  w.setTool('select')
  w.pick(a)
  w.setTool('quick')
  expect(w.selection).toEqual([a])
  w.pick(b)
  expect(w.edit?.partial.args).toEqual([a, b])
  expect(w.dirty).toBe(false)
  w.cancel()
  expect(w.selection).toEqual([a, b])
  w.createSelection()
  await tick()
  w.apply()
  expect(w.dirty).toBe(true)
  expect(w.selection).toEqual([])
  expect(w.quick).toBe(true)
})

it('快速新建按点选方向筛选匹配，允许无向多元扩展及增减', async () => {
  const doc = sharedCopy()
  doc.types[1].max = null
  const { w } = await setup({ ...doc, rows: [] })
  w.setTool('quick')
  w.pick(b)
  w.pick(a)
  expect(w.creationTypes.map((t) => t.code)).not.toContain('Y')
  expect(w.edit).toBeUndefined()
  w.createSelection()
  expect(w.alternatives.map((t) => t.code)).not.toContain('Y')
  w.changeType('Y')
  expect(w.edit?.partial.args).toEqual([b, a])
  w.cancel()
  w.pick(b)
  w.pick(b)
  expect(w.creationTypes.map((t) => t.code)).toContain('Y')
  w.pick(c)
  expect(w.edit?.partial).toMatchObject({ type: 'X', args: [a, b, c] })
})

it('快速新建跳过同址结果，保留能够扩展成合法组合的前缀', async () => {
  const doc = sharedCopy()
  doc.types[1].max = null
  const { w } = await setup(doc)
  w.setTool('quick')
  w.pick(a)
  w.pick(b)
  expect(w.creationTypes).toEqual([])
  expect(w.choices).toEqual([a, b, c])
  w.createSelection()
  expect(w.edit).toBeUndefined()
  w.pick(c)
  expect(w.edit?.partial).toMatchObject({ type: 'X', args: [a, b, c] })
})
