import { useCallback, useEffect, useState } from 'react'
import { DatabaseBackup, ShieldCheck, FolderOpen, Download, RotateCcw } from 'lucide-react'
import { call } from '../lib/api'
import { useApp } from '../lib/app-context'
import { Button, Field, Input, Notice, Select, Stat, Table } from '../components/ui'
import { formatDateTimeBR } from '@shared/money'
import { cn } from '../lib/utils'

type Backup = { file: string; name: string; sizeBytes: number; modifiedAt: string }
const kb = (n: number) => n > 1_048_576 ? `${(n / 1_048_576).toFixed(1).replace('.', ',')} MB` : `${Math.max(1, Math.round(n / 1024))} KB`
const labelOf = (name: string) => name.includes('-diario') ? 'Automático (diário)' : name.includes('-pre-migracao') ? 'Antes de atualizar' : name.includes('-antes-da-restauracao') ? 'Antes de restaurar' : 'Manual'

function BackupTab() {
  const { run, toast, info } = useApp()
  const [list, setList] = useState<Backup[]>([]); const [ext, setExt] = useState(''); const [days, setDays] = useState('30')
  const [integrity, setIntegrity] = useState<{ ok: boolean; messages: string[] } | null>(null)
  const load = useCallback(() => { void call<Backup[]>('backup:list').then(setList); void call<Record<string, string>>('settings:get').then((s) => { setExt(s.backup_external_dir ?? ''); setDays(s.backup_retention_days ?? '30') }) }, [])
  useEffect(load, [load])
  const last = list[0]
  const age = last ? Math.floor((Date.now() - new Date(last.modifiedAt).getTime()) / 86_400_000) : null
  return (
    <div className="space-y-5">
      {!last ? <Notice tone="bad">Ainda não existe nenhum backup. Clique em “Fazer backup agora”.</Notice>
        : age! >= 2 ? <Notice tone="warn">O último backup tem {age} dias. Abra o programa todo dia ou faça um backup agora.</Notice>
          : <Notice tone="ok">Último backup: {formatDateTimeBR(last.modifiedAt)}.</Notice>}
      {!ext && <Notice tone="warn">Sem cópia externa. Se o computador estragar, os backups daqui se perdem junto. Escolha uma pasta num pendrive/HD externo.</Notice>}
      <div className="flex flex-wrap gap-3">
        <Button variant="ok" onClick={async () => { const r = await run(() => call<{ external: boolean; externalError: string | null }>('backup:create'), 'Backup feito com sucesso'); if (r) { load(); if (r.externalError) toast('error', `O backup foi feito aqui no computador, mas NÃO foi copiado para a pasta externa (${r.externalError}). Confira se o pendrive está conectado.`) } }}><DatabaseBackup size={22} />Fazer backup agora</Button>
        <Button variant="ghost" onClick={async () => { const r = await run(() => call<{ ok: boolean; messages: string[] }>('backup:verify')); if (r) { setIntegrity(r); toast(r.ok ? 'ok' : 'error', r.ok ? 'Banco de dados íntegro' : 'Problema encontrado no banco de dados') } }}><ShieldCheck size={22} />Verificar integridade</Button>
        <Button variant="ghost" onClick={async () => { const p = await run(() => call<string | null>('backup:pickExternal')); if (p) { setExt(p); toast('ok', 'Cópia externa configurada') } }}><FolderOpen size={22} />Escolher pasta de cópia externa</Button>
        <Button variant="danger" onClick={async () => { await run(() => call('backup:restore', {})) }}><RotateCcw size={22} />Restaurar de um arquivo…</Button>
      </div>
      {integrity && (integrity.ok ? <Notice tone="ok">Verificação concluída: nenhum problema.</Notice> : <Notice tone="bad">Problemas: {integrity.messages.join('; ')}</Notice>)}
      <div className="grid grid-cols-3 gap-3"><Stat label="Backups guardados" value={String(list.length)} /><Stat label="Pasta de cópia externa" value={ext ? 'Configurada' : 'Não configurada'} tone={ext ? 'ok' : 'warn'} /><Stat label="Dados" value={info?.demo ? 'DEMONSTRAÇÃO' : 'Reais'} tone={info?.demo ? 'warn' : 'ok'} /></div>
      {ext && <p className="text-sm text-cinza">Cópia externa: <b>{ext}</b>. Cada backup novo é copiado para lá automaticamente.</p>}
      <Table head={['Quando', 'Tipo', 'Tamanho', '']}>
        {list.map((b) => (
          <tr key={b.name}><td className="font-semibold">{formatDateTimeBR(b.modifiedAt)}</td><td>{labelOf(b.name)}</td><td>{kb(b.sizeBytes)}</td>
            <td className="text-right whitespace-nowrap">
              <Button variant="ghost" className="!min-h-[40px] mr-2" onClick={async () => { const p = await run(() => call<string | null>('backup:export', { file: b.file })); if (p) toast('ok', `Copiado para ${p}`) }}><Download size={18} />Copiar para…</Button>
              <Button variant="danger" className="!min-h-[40px]" onClick={async () => { const r = await run(() => call<{ safetyCopy: string | null } | null>('backup:restore', { file: b.file })); if (r) toast('ok', 'Backup restaurado') }}>Restaurar</Button></td></tr>
        ))}
        {!list.length && <tr><td colSpan={4} className="text-center text-cinza py-6">Nenhum backup.</td></tr>}
      </Table>
      <p className="text-sm text-cinza">O programa faz um backup por dia sozinho e outro antes de qualquer atualização do banco. Backups antigos (mais de {days} dias) são apagados automaticamente, mas os 5 mais recentes sempre ficam. Ao restaurar, o banco atual é guardado antes numa cópia de segurança.</p>
    </div>
  )
}

type Audit = { id: string; occurred_at: string; action: string; entity: string; person_name: string | null; reason: string | null; before_json: string | null; after_json: string | null }
const ACTION: Record<string, string> = { 'sale.finalize': 'Venda', 'sale.cancel': 'Venda cancelada', 'sale.return': 'Devolução', 'stock.count': 'Conferência de estoque', 'stock.ajuste': 'Ajuste de estoque', 'stock.perda': 'Perda de estoque', 'stock.avaria': 'Avaria de estoque', 'cash.open': 'Caixa aberto', 'cash.close': 'Caixa fechado', 'service.complete': 'Serviço concluído', 'service.cancel': 'Serviço cancelado', 'mechanic.settle': 'Repasse a mecânico', 'mechanic.profile': 'Regra de mecânico alterada', 'finance.transfer': 'Transferência', 'expense.create': 'Despesa' }
function AuditTab() {
  const [text, setText] = useState(''); const [days, setDays] = useState('7'); const [rows, setRows] = useState<Audit[]>([]); const [open, setOpen] = useState<string | null>(null)
  useEffect(() => {
    const t = setTimeout(() => { const to = new Date(Date.now() + 86_400_000).toISOString(), from = new Date(Date.now() - Number(days) * 86_400_000).toISOString(); void call<Audit[]>('audit:list', { from, to, text: text || undefined }).then(setRows) }, 200)
    return () => clearTimeout(t)
  }, [text, days])
  return (
    <div className="space-y-4">
      <Notice tone="warn">Este histórico mostra quem foi escolhido no campo “Responsável”. Não há senha, então não prova quem realmente fez.</Notice>
      <div className="flex gap-3"><Input className="max-w-sm" placeholder="Filtrar (ex.: cancel, estoque, motivo)" value={text} onChange={(e) => setText(e.target.value)} />
        <Select className="!w-48" value={days} onChange={(e) => setDays(e.target.value)}><option value="1">Último dia</option><option value="7">Últimos 7 dias</option><option value="30">Últimos 30 dias</option><option value="365">Último ano</option></Select></div>
      <Table head={['Quando', 'O que aconteceu', 'Responsável', 'Motivo']}>
        {rows.flatMap((r) => [
          <tr key={r.id} className="cursor-pointer hover:bg-gelo" onClick={() => setOpen(open === r.id ? null : r.id)}><td>{formatDateTimeBR(r.occurred_at)}</td><td className="font-semibold">{ACTION[r.action] ?? r.action}</td><td>{r.person_name ?? '—'}</td><td>{r.reason ?? ''}</td></tr>,
          open === r.id ? <tr key={r.id + 'd'}><td colSpan={4} className="bg-gelo text-sm font-mono whitespace-pre-wrap">{[r.before_json && `Antes: ${r.before_json}`, r.after_json && `Depois: ${r.after_json}`].filter(Boolean).join('\n') || 'Sem detalhes.'}</td></tr> : null
        ])}
        {!rows.length && <tr><td colSpan={4} className="text-center text-cinza py-6">Nenhum registro.</td></tr>}
      </Table>
    </div>
  )
}

function PrefsTab() {
  const { run, info, soundOn, setSoundOn, toast } = useApp()
  const [s, setS] = useState<Record<string, string>>({}); const [auto, setAuto] = useState(false)
  useEffect(() => { void call<Record<string, string>>('settings:get').then(setS) }, [])
  useEffect(() => { if (info) setAuto(!!(info as { autostart?: boolean }).autostart) }, [info])
  const set = async (key: string, value: string) => { if (await run(() => call('settings:set', { key, value }), 'Salvo') !== undefined) setS((x) => ({ ...x, [key]: value })) }
  return (
    <div className="space-y-6 max-w-2xl">
      <label className="flex items-center gap-3 text-lg font-semibold cursor-pointer"><input type="checkbox" className="w-6 h-6" checked={auto} onChange={async (e) => { const v = e.target.checked; if (await run(() => call('app:setAutostart', { enabled: v })) !== undefined) { setAuto(v); toast('ok', v ? 'O programa abrirá junto com o Windows' : 'Abertura automática desligada') } }} />Abrir o programa junto com o Windows</label>
      <label className="flex items-center gap-3 text-lg font-semibold cursor-pointer"><input type="checkbox" className="w-6 h-6" checked={soundOn} onChange={(e) => setSoundOn(e.target.checked)} />Sons de confirmação e de erro</label>
      <div><label className="flex items-center gap-3 text-lg font-semibold cursor-pointer"><input type="checkbox" className="w-6 h-6" checked={s.allow_negative_stock === '1'} onChange={(e) => set('allow_negative_stock', e.target.checked ? '1' : '0')} />Permitir vender com estoque zerado ou negativo</label>
        <p className="text-sm text-cinza ml-9">Desligado (recomendado): o programa não deixa vender o que não tem no estoque.</p></div>
      <Field label="Guardar backups por quantos dias?" className="max-w-xs"><Select value={s.backup_retention_days ?? '30'} onChange={(e) => set('backup_retention_days', e.target.value)}>{['15', '30', '60', '90', '180', '365'].map((d) => <option key={d} value={d}>{d} dias</option>)}</Select></Field>
      <div className={cn('text-sm text-cinza space-y-1 border-t border-grafite/15 pt-4')}><div>Versão do programa: <b>{info?.version}</b></div><div>Arquivo do banco: <b>{info?.dbFile}</b></div><div>Pasta dos backups: <b>{info?.backupDir}</b></div></div>
    </div>
  )
}

export function SettingsPage() {
  const [tab, setTab] = useState<'backup' | 'audit' | 'prefs'>('backup')
  const tabs = [['backup', 'Backup e segurança'], ['audit', 'Histórico de ações'], ['prefs', 'Preferências']] as const
  return (
    <div className="max-w-6xl space-y-4">
      <h1 className="text-3xl font-bold">Ajustes</h1>
      <div className="flex gap-2" role="tablist">{tabs.map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={cn('px-5 min-h-[48px] rounded-lg font-semibold', tab === k ? 'bg-grafite text-white' : 'bg-white border-2 border-grafite/20')}>{l}</button>)}</div>
      {tab === 'backup' && <BackupTab />}{tab === 'audit' && <AuditTab />}{tab === 'prefs' && <PrefsTab />}
    </div>
  )
}
