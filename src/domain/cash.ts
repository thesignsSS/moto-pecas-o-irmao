/** Troco = recebido − devido. Lança se o valor recebido for insuficiente. */
export function calcChange(dueCents: number, tenderedCents: number): number {
  if (tenderedCents < dueCents) throw new RangeError('Valor recebido menor que o valor devido')
  return tenderedCents - dueCents
}
