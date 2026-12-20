export function rememberedDocument(key: string) {
  try {
    return sessionStorage.getItem(key) ?? undefined
  } catch {
    return undefined
  }
}

export function rememberDocument(key: string, id: string) {
  try {
    sessionStorage.setItem(key, id)
  } catch {
    // 浏览器禁用会话存储时仍允许切换文书。
  }
}
