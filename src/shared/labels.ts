/** Montagem do HTML de etiquetas (puro, testável). O SVG do código de barras vem pronto do renderer. */
export type LabelSize = '50x30' | '40x25' | '60x40' | 'a4'
export type Label = { name: string; priceCents: number; code: string; svg: string }

export const LABEL_SIZES: Record<LabelSize, string> = {
  '50x30': 'Etiqueta 50 × 30 mm (térmica)', '40x25': 'Etiqueta 40 × 25 mm (térmica)', '60x40': 'Etiqueta 60 × 40 mm (térmica)', a4: 'Folha A4 comum (3 colunas)'
}

export const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string))
const brl = (c: number) => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

/** Só aceita SVG gerado pelo gerador de barras (sem scripts/eventos). */
export function safeSvg(svg: string): string {
  if (!/^<svg[\s>]/.test(svg) || /<script|\son\w+\s*=|javascript:|<foreignObject|<image|href\s*=/i.test(svg)) throw new Error('Código de barras inválido')
  return svg
}

export function buildLabelsHtml(labels: Label[], size: LabelSize): string {
  const sheet = size === 'a4'
  const [w, h] = sheet ? [63, 38] : size.split('x').map(Number)
  const css = `
@page { size: ${sheet ? 'A4' : `${w}mm ${h}mm`}; margin: ${sheet ? '8mm' : '0'}; }
* { box-sizing: border-box; } body { margin: 0; font-family: Arial, Helvetica, sans-serif; color: #000; }
.sheet { ${sheet ? 'display:grid;grid-template-columns:repeat(3,1fr);gap:2mm;' : ''} }
.label { width: ${w}mm; height: ${h}mm; padding: 1.5mm 2mm; overflow: hidden; text-align: center; ${sheet ? 'border:0.2mm dashed #999;' : 'page-break-after: always;'} display:flex; flex-direction:column; justify-content:space-between; }
.name { font-size: ${h <= 25 ? 7 : 9}pt; font-weight: 700; line-height: 1.1; max-height: 2.3em; overflow: hidden; }
.price { font-size: ${h <= 25 ? 10 : 13}pt; font-weight: 700; }
.bar { flex: 1; min-height: 0; display:flex; align-items:center; justify-content:center; } .bar svg { max-width: 100%; max-height: ${h - 12}mm; }`
  const body = labels.map((l) => `<div class="label"><div class="name">${escapeHtml(l.name)}</div><div class="bar">${safeSvg(l.svg)}</div><div class="price">${brl(l.priceCents)}</div></div>`).join('')
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><style>${css}</style></head><body><div class="sheet">${body}</div></body></html>`
}
