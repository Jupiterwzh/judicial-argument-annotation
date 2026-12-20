// 色相只由代码决定，调整名称、顺序或其他类型不会改变已有配色。
export function codeHue(code: string) {
  let hash = 2166136261
  for (const char of code) hash = Math.imul(hash ^ char.codePointAt(0)!, 127)
  return (hash >>> 0) % 360
}
