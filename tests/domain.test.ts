import { describe, it, expect } from 'vitest'
import { weightedAverageCost, allocate } from '../src/domain/inventory'
import { gs1CheckDigit, isEan13, isEan8, isUpcA, internalEan13, identifyBarcode, normalizeScan } from '../src/domain/barcode'
import { calcChange } from '../src/domain/cash'
import { parseBRL, formatBRL } from '../src/shared/money'

describe('custo médio ponderado', () => {
  it('estoque zero assume custo da entrada', () => expect(weightedAverageCost(0, 0, 10, 500)).toBe(500))
  it('pondera por quantidade', () => expect(weightedAverageCost(10, 1000, 10, 2000)).toBe(1500))
  it('arredonda para centavos inteiros', () => expect(weightedAverageCost(1, 100, 2, 101)).toBe(101))
  it('estoque negativo não pesa', () => expect(weightedAverageCost(-5, 999, 4, 300)).toBe(300))
})
describe('allocate', () => {
  it('não perde centavos', () => { const r = allocate(100, [1, 1, 1]); expect(r.reduce((a, b) => a + b)).toBe(100) })
})
describe('códigos de barras', () => {
  it('valida EAN-13 / EAN-8 / UPC-A', () => {
    expect(isEan13('7891000100103')).toBe(true)
    expect(isEan13('7891000100104')).toBe(false)
    expect(isEan8('96385074')).toBe(true)
    expect(isUpcA('036000291452')).toBe(true)
  })
  it('gera código interno EAN-13 válido, com zeros preservados', () => {
    const c = internalEan13(1)
    expect(c).toHaveLength(13); expect(c.startsWith('20')).toBe(true); expect(isEan13(c)).toBe(true)
    expect(gs1CheckDigit(c.slice(0, -1))).toBe(Number(c.slice(-1)))
  })
  it('identifica tipos e normaliza leitura sem perder zeros', () => {
    expect(identifyBarcode('ABC-123')).toBe('CODE-128')
    expect(normalizeScan('0000123\r\n')).toBe('0000123')
  })
})
describe('troco e dinheiro', () => {
  it('calcula troco', () => expect(calcChange(4550, 5000)).toBe(450))
  it('rejeita valor insuficiente', () => expect(() => calcChange(5000, 4000)).toThrow())
  it('parse/format BRL em centavos', () => {
    expect(parseBRL('R$ 1.234,56')).toBe(123456); expect(parseBRL('10')).toBe(1000); expect(parseBRL('abc')).toBeNull()
    expect(formatBRL(123456).replace(/\s/g, ' ')).toContain('1.234,56')
  })
})
