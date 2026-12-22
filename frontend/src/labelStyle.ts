import { computed } from 'vue'
import type { Workbench } from './core'
import { labelPath } from './core/annotations'
import { codeHue } from './codeHue'

function style(root: string) {
  const hue = codeHue(root)
  return { '--tag': `oklch(45% 0.13 ${hue})`, '--tint': `oklch(94% 0.04 ${hue})` }
}

export function useLabelStyles(w: Pick<Workbench, 'labels'>) {
  return computed(
    () =>
      new Map(
        w.labels.map((label) => {
          const root = labelPath(w.labels, label.code)?.[0]
          return [label.code, root && style(root)]
        }),
      ),
  )
}
