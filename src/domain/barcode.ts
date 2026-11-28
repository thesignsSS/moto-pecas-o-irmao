/** Dígito verificador GS1 (EAN-13/EAN-8/UPC-A) para o corpo sem o último dígito. */
export function gs1CheckDigit(body: string): number {
  let sum = 0
  const digits = body.split('').reverse()
  digits.forEach((d, i) => { sum += Number(d) * (i % 2 === 0 ? 3 : 1) })
  return (10 - (sum % 10)) % 10
}
function validGs1(code: string, len: number): boolean {
  return new RegExp(`^\\d{${len}}$`).test(code) && gs1CheckDigit(code.slice(0, -1)) === Number(code.slice(-1))
}
export const isEan13 = (c: string) => validGs1(c, 13)
export const isEan8 = (c: string) => validGs1(c, 8)
export const isUpcA = (c: string) => validGs1(c, 12)
/** Code 128 (subset B): ASCII imprimível. Aceita códigos internos de até 40 caracteres. */
export const isCode128Compatible = (c: string) => /^[\x20-\x7E]{1,40}$/.test(c)

export type BarcodeKind = 'EAN-13' | 'EAN-8' | 'UPC-A' | 'CODE-128' | 'INVALIDO'
export function identifyBarcode(code: string): BarcodeKind {
  if (isEan13(code)) return 'EAN-13'
  if (isEan8(code)) return 'EAN-8'
  if (isUpcA(code)) return 'UPC-A'
  if (isCode128Compatible(code)) return 'CODE-128'
  return 'INVALIDO'
}

/** Código interno EAN-13 de uso restrito da loja (prefixo 2x): "20" + 10 dígitos de sequência + verificador. */
export function internalEan13(seq: number): string {
  if (!Number.isInteger(seq) || seq < 1 || seq > 9_999_999_999) throw new RangeError('Sequência inválida')
  const body = '20' + String(seq).padStart(10, '0')
  return body + gs1CheckDigit(body)
}

/** Leitores às vezes enviam espaços/CR/LF. Mantém zeros à esquerda (sempre texto). */
export function normalizeScan(raw: string): string {
  return raw.replace(/[\r\n\t]/g, '').trim()
}
