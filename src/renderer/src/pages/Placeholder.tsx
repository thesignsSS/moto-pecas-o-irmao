import { Notice } from '../components/ui'
export function PlaceholderPage({ title, phase }: { title: string; phase: string }) {
  return (
    <div className="max-w-2xl space-y-4">
      <h1 className="text-3xl font-bold">{title}</h1>
      <Notice tone="warn">Este módulo ainda não foi implementado ({phase} do plano). Nada aqui é simulado.</Notice>
    </div>
  )
}
