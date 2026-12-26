import { asWorkbenchCopy, type Comparison, type Review, type ReviewCopy } from './adjudication'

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
  review?: Review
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
  comparison?: Comparison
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

export function createApi(adjudicating = false) {
  const base = adjudicating ? '/api/adjudications' : '/api/documents'
  async function copy(...args: Parameters<typeof request>) {
    if (!adjudicating) return request<DocumentCopy>(...args)
    const result = await request<ReviewCopy>(...args)
    if (!Number.isInteger(result.range?.start) || !Number.isInteger(result.range?.end))
      throw new ApiError('裁定服务版本不匹配，请更新后端后重新加载。', 409, [])
    return asWorkbenchCopy(result)
  }
  // 响应丢失时，同一版本的同一写入必须沿用原请求标识。
  const pending = new Map<string, string>()
  return {
    clear: () => pending.clear(),
    list: () => request<Summary[]>(base),
    load: (id: string) => copy(base + '/' + encodeURIComponent(id)),
    async write(
      doc: DocumentCopy,
      action: 'draft' | 'submit' | 'withdraw' | 'reset',
      draft: Draft,
    ) {
      const { version, binding } = doc
      const content = {
        range: draft.range,
        items: draft.items,
        confirmed: draft.review?.confirmed,
        ...(doc.comparison?.supportsEditingBase && { editingBase: draft.review?.editingBase }),
        ...(doc.comparison?.legacyConfirmation && { rangeConfirmed: true }),
      }
      const payload =
        action === 'withdraw' || action === 'reset'
          ? { version, binding }
          : { version, binding, ...content }
      const verb = adjudicating && action === 'submit' ? 'finalize' : action
      const path = `${base}/${encodeURIComponent(doc.id)}/${verb}`
      const body = JSON.stringify(payload)
      const key = pending.get(path + body) ?? crypto.randomUUID()
      pending.set(path + body, key)
      const result = await copy(path, action === 'draft' ? 'PUT' : 'POST', body, key)
      pending.clear()
      return result
    },
  }
}
