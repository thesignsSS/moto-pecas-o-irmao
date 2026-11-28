/** CSV para Excel pt-BR: separador ";", decimal ",", CRLF. Texto que parece fórmula recebe apóstrofo (anti CSV-injection). */
export type CsvType = 'text' | 'money' | 'int' | 'date'
export type CsvColumn = { key: string; label: string; type?: CsvType }

const brDate = (iso: string) => {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString('pt-BR')
}

export function csvCell(value: unknown, type: CsvType = 'text'): string {
  if (value === null || value === undefined || value === '') return ''
  let s: string
  if (type === 'money' && typeof value === 'number') s = (value / 100).toFixed(2).replace('.', ',')
  else if (type === 'int' && typeof value === 'number') s = String(value)
  else if (type === 'date' && typeof value === 'string') s = brDate(value)
  else {
    s = String(value)
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`
  }
  return /[";\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export function toCsv(columns: CsvColumn[], rows: Array<Record<string, unknown>>): string {
  const head = columns.map((c) => csvCell(c.label)).join(';')
  const body = rows.map((r) => columns.map((c) => csvCell(r[c.key], c.type)).join(';'))
  return [head, ...body].join('\r\n') + '\r\n'
}
