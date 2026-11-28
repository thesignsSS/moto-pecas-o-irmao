/** Custo médio ponderado (centavos inteiros, arredondado). Estoque <= 0 não pesa na média. */
export function weightedAverageCost(currentQty: number, currentAvgCents: number, inQty: number, inUnitCostCents: number): number {
  if (inQty <= 0) return currentAvgCents
  const base = Math.max(currentQty, 0)
  if (base === 0) return inUnitCostCents
  return Math.round((base * currentAvgCents + inQty * inUnitCostCents) / (base + inQty))
}

/** Rateia `total` entre pesos (maior resto) sem perder centavos. */
export function allocate(total: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0)
  if (sum === 0) return weights.map(() => 0)
  const raw = weights.map((w) => (total * w) / sum)
  const floors = raw.map(Math.floor)
  let rest = total - floors.reduce((a, b) => a + b, 0)
  const order = raw.map((r, i) => ({ i, f: r - Math.floor(r) })).sort((a, b) => b.f - a.f)
  for (const o of order) { if (rest <= 0) break; floors[o.i]++; rest-- }
  return floors
}
