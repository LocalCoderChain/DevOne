export interface Project {
  name: string
  repo: boolean
  commit?: string
  synced_at?: string
}

export interface Models { models: string[]; available: boolean; default: string }
export interface Check { label: string; ok: boolean }
export interface Files { files: string[]; functions: number; classes: number; chunks: number }
export interface Tool { name: string; output: string }
export interface ChatMessage { role: 'user' | 'assistant'; content: string; tools?: Tool[]; failed?: boolean }
export interface ChatReply { answer: string; tools: Tool[]; tokens: number }
export interface Progress { done: number; total: number; path: string }

export interface SyncResult {
  collection: string
  status: 'up_to_date' | 'first_ingest' | 'synced'
  files_ingested: number
  files_deleted: number
  total_chunks: number
  commit_sha: string
  elapsed_seconds: number
}

export interface UploadResult {
  collection: string
  files: { name: string; functions: number; classes: number; total_chunks: number }[]
}

export interface Usage {
  total_queries: number
  total_input_tokens: number
  total_output_tokens: number
  total_tokens: number
  by_model: Record<string, { input: number; output: number; total: number; queries: number }>
  recent: { model: string; source: string; total_tokens: number; timestamp: string }[]
}

async function request(path: string, init: RequestInit = {}): Promise<Response> {
  let response: Response
  try {
    response = await fetch(`/api${path}`, { ...init, headers: { 'X-DevOne': '1', ...init.headers } })
  } catch {
    throw new Error('Cannot reach the DevOne API. Is `python api.py` running?')
  }
  if (!response.ok) {
    const body = await response.json().catch(() => null)
    throw new Error(typeof body?.detail === 'string' ? body.detail : `Request failed (${response.status})`)
  }
  return response
}

export const get = async <T>(path: string): Promise<T> => (await request(path)).json()

export const post = async <T>(path: string, body: unknown): Promise<T> =>
  (await request(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })).json()

export const del = async <T>(path: string): Promise<T> => (await request(path, { method: 'DELETE' })).json()

export async function upload(files: File[]): Promise<UploadResult> {
  const form = new FormData()
  files.forEach((f) => form.append('files', f))
  return (await request('/files', { method: 'POST', body: form })).json()
}

/** POST to an endpoint that answers with one JSON event per line. */
export async function postStream<T>(path: string, body: unknown, onProgress: (p: Progress) => void): Promise<T> {
  const response = await request(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = ''
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    buffer += value
    const lines = buffer.split('\n')
    buffer = lines.pop()!
    for (const line of lines) {
      const event = JSON.parse(line)
      if (event.type === 'progress') onProgress(event)
      else if (event.type === 'error') throw new Error(event.message)
      else return event.data as T
    }
  }
  throw new Error('The connection closed before a result arrived.')
}
