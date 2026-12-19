import { computed } from 'vue'
import type { Workbench } from './core'
import { labelPath } from './core/annotations'

// 使用一级代码确定色相，重排、改名或新增同级标签不会改变已有配色。
function style(root: string) {
  let hash = 2166136261
  for (const char of root) hash = Math.imul(hash ^ char.codePointAt(0)!, 127)
  const hue = (hash >>> 0) % 360
  return { '--tag': `oklch(45% 0.13 ${hue})`, '--tint': `oklch(94% 0.04 ${hue})` }
}

export function useLabelStyles(w: Pick<Workbench, 'labels'>) {
  return computed(() => new Map(w.labels.map(label => {
    const root = labelPath(w.labels, label.code)?.[0]
    return [label.code, root && style(root)]
  })))
}
