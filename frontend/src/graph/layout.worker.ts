import { layout, type GraphInput, type Diagram } from './layout'

export type Update = { progress: number } | { result: Diagram } | { error: string }

self.onmessage = ({ data }: MessageEvent<GraphInput>) => {
  const send = (update: Update) => self.postMessage(update)
  try {
    const result = layout(data, fraction => send({ progress: Math.floor(fraction * 100) }))
    send({ result })
  } catch (error) {
    send({ error: error instanceof Error ? error.message : '布局失败' })
  }
}
