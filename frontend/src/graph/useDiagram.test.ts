import { effectScope, nextTick, ref } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import type { Update } from './layout.worker'
import { useDiagram } from './useDiagram'

class TestWorker {
  static instances: TestWorker[] = []
  onmessage: ((event: { data: Update }) => void) | null = null
  postMessage = vi.fn()
  terminate = vi.fn()
  constructor() {
    TestWorker.instances.push(this)
  }
  send(data: Update) {
    this.onmessage?.({ data })
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
  TestWorker.instances.length = 0
})

it('切换图时丢弃旧进度和结果，失败后可按最新快照重试', async () => {
  vi.stubGlobal('Worker', TestWorker)
  const scope = effectScope()
  const propositions = ref(['P1'])
  const view = scope.run(() =>
    useDiagram(() => ({ propositions: propositions.value, rows: [], types: [] })),
  )!
  const [first] = TestWorker.instances
  first.send({ progress: 40 })
  expect(view.progress.value).toEqual(40)
  propositions.value.push('P2')
  await nextTick()
  expect(first.terminate).toHaveBeenCalled()
  first.send({ progress: 90 })
  first.send({ result: { nodes: [], links: [], groups: [['P1']] } })
  expect(view.progress.value).toBe(0)
  expect(view.diagram.value.groups).toEqual([])
  TestWorker.instances[1].send({ error: '布局失败' })
  expect(view.error.value).toBe('布局失败')
  view.retry.value++
  await nextTick()
  const retry = TestWorker.instances[2]
  expect(retry.postMessage).toHaveBeenCalledWith({
    propositions: ['P1', 'P2'],
    rows: [],
    types: [],
  })
  retry.send({ result: { nodes: [], links: [], groups: [['P1', 'P2']] } })
  expect(view.error.value).toBe('')
  expect(view.progress.value).toBe(100)
  expect(view.diagram.value.groups).toEqual([['P1', 'P2']])
  scope.stop()
})

it('编辑沿用上一次完成的图与手工位置，恢复自动布局时清除两者', async () => {
  vi.stubGlobal('Worker', TestWorker)
  const scope = effectScope()
  const propositions = ref(['P1'])
  const view = scope.run(() =>
    useDiagram(() => ({ propositions: propositions.value, rows: [], types: [] })),
  )!
  const diagram = { nodes: [], links: [], groups: [] }
  TestWorker.instances[0].send({ result: diagram })
  view.pins.value.set('P1', { x: 10, y: 20 })
  propositions.value.push('P2')
  await nextTick()
  const [request] = TestWorker.instances[1].postMessage.mock.calls[0]
  expect(structuredClone(request).previous).toEqual({
    diagram,
    pins: new Map([['P1', { x: 10, y: 20 }]]),
  })
  view.reset()
  await nextTick()
  expect(view.pins.value.size).toBe(0)
  expect(TestWorker.instances[2].postMessage.mock.calls[0][0]).not.toHaveProperty('previous')
  scope.stop()
})
