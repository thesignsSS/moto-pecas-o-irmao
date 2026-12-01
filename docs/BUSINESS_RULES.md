# Regras de negócio
(Cada regra tem teste em `tests/`.)

**Estoque**: derivado de `stock_movements`; nunca editado no cadastro. Estoque negativo bloqueado (config `allow_negative_stock`). Perda/avaria sempre saída; ajuste exige motivo. Conferência física gera ajuste por divergência.
**Custo médio**: `round((q·c + qe·ce)/(q+qe))`; estoque ≤0 não pesa. Entram na média: inventário inicial, compra, devolução, cancelamento (ao custo original). Saídas usam o custo médio vigente, gravado no item vendido (histórico imutável).
**Venda**: atômica (venda, itens, saídas, recebimentos, recebível, auditoria). Pagamentos devem somar o total. Dinheiro: troco calculado; só o valor da venda entra no caixa. Fiado exige cliente e não gera entrada financeira. Desconto da venda é rateado por maior resto.
**Cancelamento**: justificativa obrigatória; estorna lançamentos, repõe estoque, cancela fiado; não apaga nada; recusado se já houver devolução.
**Devolução**: até o saldo vendido; reembolso proporcional (último lote exato); primeiro abate o fiado em aberto, o resto sai pela forma escolhida.
**Compra**: saída financeira só do valor pago; saldo vira conta a pagar; quitar a conta paga só o saldo (sem dupla contagem). Compra de estoque não é despesa — vira CMV na venda.
**Caixa**: esperado = abertura + lançamentos em dinheiro da sessão. PIX/cartão só informativos. Divergência exige justificativa e não gera lançamento. **Com o caixa fechado nada que envolva dinheiro ou serviço é registrado**: venda, cancelamento/devolução, abertura/conclusão/pagamento/cancelamento de serviço, entrada de peças, pagamento de conta, recebimento de fiado, despesa, repasse e transferência que envolva o caixa (`requireOpenCash`). A tela mostra "O caixa está fechado" com botão para abrir. Cadastro de produtos, estoque, relatórios e ajustes continuam liberados.
**Classificação**: transferência (neutra), aporte, retirada do proprietário e despesa são categorias distintas; retirada não entra em "despesas".
**Auditoria**: indicativa, sem autenticação; não é prova de autoria.
**Oficina**:
- OS: aberta → em andamento → concluída (ou cancelada). Concluir ≠ receber: o pagamento é um passo separado, só após concluir; parcial e fiado permitidos.
- Peças: só baixam do estoque na conclusão (`consumo_servico`, custo médio histórico), uma única vez; falta de estoque impede concluir e desfaz tudo.
- Divisão incide só sobre a MÃO DE OBRA (peças nunca). Modelos: `proprietario` (tudo da oficina), `percentual` (mecânico recebe X%), `independente` (paga à oficina X% ou valor fixo por serviço, limitado ao valor da mão de obra). Arredondamento: sobra fica com a oficina; mecânico+oficina = mão de obra sempre.
- A regra do mecânico é congelada na abertura da OS (`split_config_json`); mudar o perfil afeta só OS novas. Mudar o mecânico da OS reaplica o perfil dele.
- Recebimento vai para categorias separadas (peças = `sale_parts`, mão de obra = `service_income`), proporcional ao valor pago.
- Repasse: só de serviços concluídos, totalmente pagos e sem fiado em aberto; sai como `mechanic_payout` (dinheiro ou PIX). Para mecânico independente o repasse é valor repassado do cliente, não custo da oficina: a DRE já trata por `model`.

**DRE / relatórios**: faturamento por competência (data da venda ou da conclusão do serviço), líquido de devoluções e cancelamentos; CMV = custo histórico gravado nos itens; comissão = parte do mecânico `percentual`; mecânico `independente` entra só com a contribuição à oficina; despesas = categorias `despesa` pela data do lançamento (estornos abatem); compra de estoque, retirada, aporte e transferência ficam fora do resultado. Produtos vendidos incluem peças de serviços e descontam devoluções. CSV: `;` como separador, decimal com vírgula, BOM UTF-8 para Excel, texto que começa com `= + - @` recebe apóstrofo.
- Cancelar OS concluída: estorna recebimentos, devolve peças, anula fiado e divisão; bloqueado se o repasse já foi pago. Não há desconto/sinal antecipado nem troco em OS (simplificação).

**Login (Velomac 0.2)**: o app só funciona depois de entrar com usuário e senha. Senha guardada como hash scrypt; sessão por token de 30 dias renovado a cada uso (o banco guarda só o SHA-256 do token); 10 senhas erradas por IP bloqueiam por 15 min; trocar a senha derruba as sessões. "Quem está atendendo" continua sendo a pessoa registrada na auditoria (não é senha). Restaurar backup não desfaz contas nem sessões.
