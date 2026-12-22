export interface Span {
  start: number
  end: number
}

export interface Segment extends Span {
  id: string
  text: string
  labels: string[]
}

export interface Draft {
  range: Span
  items: Segment[]
}

export interface Label {
  code: string
  name: string
  description: string
  parent: string | null
  terminal: boolean
  proposition: boolean
  individual: boolean | null
  normative: boolean | null
}

export interface Summary {
  id: string
  title: string
  submitted: boolean
}

export interface DocumentCopy extends Summary, Draft {
  text: string
  canWithdraw: boolean
  version: number
  binding: string
  labels: Label[]
}

export interface Issue {
  message: string
  id?: string
}

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public issues: Issue[],
  ) {
    super(message)
  }
}

export async function request<T>(
  path: string,
  method = 'GET',
  body?: string,
  key = '',
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetch(path, {
    method,
    signal,
    cache: 'no-store',
    headers: body
      ? { 'Content-Type': 'application/json', ...(key && { 'Idempotency-Key': key }) }
      : {},
    body,
  })
  if (!response.ok) {
    const problem = await response.json().catch(() => null)
    const issues = (problem?.issues ?? []).map(
      ({ message, itemId }: { message: string; itemId?: string }) =>
        itemId ? { message, id: itemId } : { message },
    )
    throw new ApiError(
      problem?.message || `请求失败（${response.status}）`,
      response.status,
      issues,
    )
  }
  return response.json()
}

export function createApi() {
  // 响应丢失时，同一版本的同一写入必须沿用原请求标识。
  const pending = new Map<string, string>()
  return {
    list: () => request<Summary[]>('/api/documents'),
    load: (id: string) => request<DocumentCopy>('/api/documents/' + encodeURIComponent(id)),
    async write(doc: DocumentCopy, action: 'draft' | 'submit' | 'withdraw', draft: Draft) {
      const { version, binding } = doc
      const payload = action === 'withdraw' ? { version, binding } : { version, binding, ...draft }
      const path = `/api/documents/${encodeURIComponent(doc.id)}/${action}`
      const body = JSON.stringify(payload)
      const key = pending.get(path + body) ?? crypto.randomUUID()
      pending.set(path + body, key)
      const result = await request<DocumentCopy>(
        path,
        action === 'draft' ? 'PUT' : 'POST',
        body,
        key,
      )
      pending.clear()
      return result
    },
  }
}
