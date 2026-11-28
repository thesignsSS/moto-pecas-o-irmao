import type { Ctx } from './context'
import { iso } from './context'

export type AuditInput = {
  action: string
  entity: string
  entityId?: string | null
  personId?: string | null
  before?: unknown
  after?: unknown
  reason?: string | null
}

/** Deve ser chamado dentro da mesma transação da operação auditada. */
export function recordAudit(ctx: Ctx, a: AuditInput): void {
  ctx.db
    .prepare(
      `INSERT INTO audit_events (id,occurred_at,action,entity,entity_id,person_id,before_json,after_json,reason)
       VALUES (?,?,?,?,?,?,?,?,?)`
    )
    .run(
      ctx.newId(), iso(ctx), a.action, a.entity, a.entityId ?? null, a.personId ?? null,
      a.before === undefined ? null : JSON.stringify(a.before),
      a.after === undefined ? null : JSON.stringify(a.after),
      a.reason ?? null
    )
}

export type AuditRow = { id: string; occurred_at: string; action: string; entity: string; entity_id: string | null; person_name: string | null; reason: string | null; before_json: string | null; after_json: string | null }
/** Consulta da trilha de auditoria (somente leitura). `text` filtra por ação, entidade ou motivo. */
export function listAudit(ctx: Ctx, f: { from: string; to: string; text?: string; limit?: number }): AuditRow[] {
  const like = f.text ? `%${f.text.replace(/[\\%_]/g, '\\$&')}%` : null
  return ctx.db.prepare(
    `SELECT a.id,a.occurred_at,a.action,a.entity,a.entity_id,p.name AS person_name,a.reason,a.before_json,a.after_json
     FROM audit_events a LEFT JOIN people p ON p.id=a.person_id
     WHERE a.occurred_at>=? AND a.occurred_at<? AND (? IS NULL OR a.action LIKE ? ESCAPE '\\' OR a.entity LIKE ? ESCAPE '\\' OR a.reason LIKE ? ESCAPE '\\')
     ORDER BY a.occurred_at DESC, a.rowid DESC LIMIT ?`).all(f.from, f.to, like, like, like, like, Math.min(f.limit ?? 300, 1000)) as AuditRow[]
}
