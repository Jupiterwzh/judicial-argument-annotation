import { ref, shallowRef, toRaw, watch } from 'vue'
import type { Diagram, GraphInput, Point } from './layout'
import type { Update } from './layout.worker'

export function useDiagram(input: () => GraphInput | undefined) {
  const diagram = shallowRef<Diagram>({ nodes: [], links: [], groups: [] })
  const error = ref('')
  const progress = ref(0)
  const retry = ref(0)
  const pins = ref(new Map<string, Point>())
  const rebuild = ref(0)
  let completed = -1
  // 一个快照独占一个 Worker，切换副本、撤销或连续编辑后旧结果不得覆盖新图。
  watch(
    [() => JSON.stringify(input()), retry, rebuild],
    ([snapshot, , version], _, cleanup) => {
      if (!snapshot) return
      progress.value = 0
      error.value = ''
      try {
        const worker = new Worker(new URL('./layout.worker.ts', import.meta.url), {
          type: 'module',
        })
        cleanup(() => {
          worker.onmessage = worker.onerror = null
          worker.terminate()
        })
        worker.onmessage = ({ data }: MessageEvent<Update>) => {
          if ('progress' in data) {
            progress.value = data.progress
            return
          }
          if ('result' in data) {
            completed = version
            diagram.value = data.result
            progress.value = 100
          } else error.value = data.error
          worker.terminate()
        }
        worker.onerror = () => {
          error.value = '无法生成论证图'
          worker.terminate()
        }
        const request = JSON.parse(snapshot)
        if (completed === version)
          request.previous = { diagram: diagram.value, pins: toRaw(pins.value) }
        worker.postMessage(request)
      } catch {
        error.value = '无法启动论证图计算'
      }
    },
    { immediate: true },
  )
  function reset() {
    pins.value.clear()
    rebuild.value++
  }
  return { diagram, error, progress, retry, pins, reset }
}
