// 窄屏下仅滚动目标面板，避免联动定位时带动整个工作区和论证图。
export function revealInPane(match?: Element | null) {
  const pane = match?.closest<HTMLElement>('.entries, .paper-scroll')
  if (!match || !pane) return
  const item = match.getBoundingClientRect()
  const view = pane.getBoundingClientRect()
  if (item.top < view.top) pane.scrollTop += item.top - view.top
  else if (item.bottom > view.bottom)
    pane.scrollTop += Math.min(item.top - view.top, item.bottom - view.bottom)
}
