/** Erro de regra de negócio com mensagem em pt-BR para o usuário. */
export class DomainError extends Error {
  constructor(public code: string, message: string) {
    super(message)
    this.name = 'DomainError'
  }
}
