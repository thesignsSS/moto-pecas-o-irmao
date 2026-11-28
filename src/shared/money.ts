/** Dinheiro sempre em centavos inteiros. */
export function formatBRL(cents: number): string {
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(cents / 100 + 0) // +0 evita "-R$ 0,00" (zero negativo)
}

/** Converte "12,50", "R$ 1.234,56", "10" em centavos. Retorna null se inválido. */
export function parseBRL(input: string): number | null {
  const s = input.replace(/[^\d,.-]/g, '').trim()
  if (!s) return null
  let norm = s
  if (s.includes(',')) norm = s.replace(/\./g, '').replace(',', '.')
  else if ((s.match(/\./g) ?? []).length > 1) norm = s.replace(/\./g, '')
  if (!/^-?\d+(\.\d{1,2})?$/.test(norm)) return null
  const [int, dec = ''] = norm.split('.')
  const sign = int.startsWith('-') ? -1 : 1
  return sign * (Math.abs(Number(int)) * 100 + Number(dec.padEnd(2, '0')))
}

export function formatDateBR(iso: string): string {
  return new Date(iso).toLocaleDateString('pt-BR')
}
export function formatDateTimeBR(iso: string): string {
  return new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })
}
