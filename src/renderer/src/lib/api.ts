import type { Channel, IpcResult } from '@shared/channels'

declare global {
  interface Window { api: { invoke: (channel: Channel, payload?: unknown) => Promise<IpcResult> } }
}

export class ApiError extends Error {
  constructor(public code: string, message: string) { super(message); this.name = 'ApiError' }
}

/** Chama o processo principal. Lança ApiError com mensagem em português quando a regra de negócio recusa. */
export async function call<T = any>(channel: Channel, payload?: unknown): Promise<T> {
  const r = await window.api.invoke(channel, payload ?? {})
  if (!r.ok) {
    if (r.error.code === 'unauthenticated') window.dispatchEvent(new CustomEvent('velomac:unauthenticated'))
    throw new ApiError(r.error.code, r.error.message)
  }
  return r.data as T
}
export const errMsg = (e: unknown) => (e instanceof Error ? e.message : 'Erro inesperado')
