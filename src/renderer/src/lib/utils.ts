import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'
export const cn = (...i: ClassValue[]) => twMerge(clsx(i))

let ctx: AudioContext | null = null
/** Bipe curto (opcional). Falha em silêncio. */
export function beep(kind: 'ok' | 'error' = 'ok') {
  try {
    ctx ??= new AudioContext()
    const o = ctx.createOscillator(), g = ctx.createGain()
    o.frequency.value = kind === 'ok' ? 880 : 220
    g.gain.value = 0.08
    o.connect(g); g.connect(ctx.destination)
    o.start(); o.stop(ctx.currentTime + (kind === 'ok' ? 0.08 : 0.25))
  } catch { /* sem áudio */ }
}
