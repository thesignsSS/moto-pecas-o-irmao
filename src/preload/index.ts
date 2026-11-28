import { contextBridge, ipcRenderer } from 'electron'
import { CHANNELS, type Channel, type IpcResult } from '../shared/channels'

const allowed = new Set<string>(CHANNELS)

const api = {
  invoke: (channel: Channel, payload?: unknown): Promise<IpcResult> => {
    if (!allowed.has(channel)) return Promise.resolve({ ok: false, error: { code: 'forbidden_channel', message: 'Operação não permitida' } })
    return ipcRenderer.invoke('mpoi:invoke', channel, payload)
  }
}
contextBridge.exposeInMainWorld('api', api)
export type Api = typeof api
