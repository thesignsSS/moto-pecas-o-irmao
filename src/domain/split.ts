/** Regra pura de divisão da mão de obra entre mecânico e oficina. Valores em centavos. */
export type SplitConfig =
  | { model: 'proprietario' }
  | { model: 'percentual'; shareBp: number }
  | { model: 'independente'; kind: 'percentual'; bp: number }
  | { model: 'independente'; kind: 'fixo'; cents: number }

export type Split = { mechanicCents: number; shopCents: number }

/** Divide a MÃO DE OBRA (peças nunca entram na divisão). Sobra de arredondamento fica com a oficina. */
export function computeSplit(cfg: SplitConfig, laborCents: number): Split {
  if (!Number.isInteger(laborCents) || laborCents < 0) throw new RangeError('Mão de obra inválida')
  switch (cfg.model) {
    case 'proprietario':
      return { mechanicCents: 0, shopCents: laborCents }
    case 'percentual': {
      const m = Math.round((laborCents * cfg.shareBp) / 10000)
      return { mechanicCents: m, shopCents: laborCents - m }
    }
    case 'independente': {
      const contrib = cfg.kind === 'percentual' ? Math.round((laborCents * cfg.bp) / 10000) : cfg.cents
      const shop = Math.min(laborCents, contrib) // contribuição nunca passa do valor do serviço
      return { mechanicCents: laborCents - shop, shopCents: shop }
    }
  }
}
