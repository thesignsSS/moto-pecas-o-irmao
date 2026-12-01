import readline from 'node:readline'
import { ZodError } from 'zod'
import { createVelomacServer } from './app'
import { openDatabase } from '../database/connection'
import { migrate } from '../database/migrator'
import { createCtx } from '../application/context'
import { createUser, setPassword } from '../application/auth'
import path from 'node:path'
import fs from 'node:fs'

const version = process.env.VELOMAC_VERSION ?? (() => { try { return JSON.parse(fs.readFileSync(path.resolve('package.json'), 'utf8')).version as string } catch { return 'dev' } })()
const dataDir = process.env.VELOMAC_DATA_DIR ?? path.resolve('data-server')
const demo = process.env.VELOMAC_DEMO === '1'

/** Lê a senha sem ecoar no terminal (ou do stdin, quando vem por pipe). Nunca por argumento: não fica no histórico. */
async function askPassword(prompt: string): Promise<string> {
  if (!process.stdin.isTTY) {
    const chunks: Buffer[] = []
    for await (const c of process.stdin) chunks.push(c as Buffer)
    return Buffer.concat(chunks).toString('utf8').split(/\r?\n/)[0]
  }
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true })
  const out = rl as unknown as { _writeToOutput: (s: string) => void; output: NodeJS.WriteStream }
  let muted = false
  out._writeToOutput = (s: string) => { if (!muted) out.output.write(s) }
  return new Promise((resolve) => { rl.question(prompt, (a) => { rl.close(); process.stdout.write('\n'); resolve(a) }); muted = true })
}

async function cli(cmd: string, username: string | undefined) {
  if (!username) { console.error(`Uso: ${cmd} <usuario>`); process.exit(2) }
  fs.mkdirSync(dataDir, { recursive: true })
  const db = openDatabase(path.join(dataDir, demo ? 'demo.db' : 'velomac.db'))
  migrate(db)
  const ctx = createCtx(db)
  const pass = await askPassword(`Senha para "${username}": `)
  if (cmd === 'create-user') createUser(ctx, { username, password: pass })
  else setPassword(ctx, { username, password: pass })
  db.close()
  console.log(cmd === 'create-user' ? `Usuário "${username}" criado.` : `Senha de "${username}" trocada.`)
}

const [cmd, arg] = process.argv.slice(2)
if (cmd === 'create-user' || cmd === 'set-password') {
  cli(cmd, arg).catch((e) => { console.error('Erro:', e instanceof ZodError ? e.issues[0]?.message : (e as Error).message); process.exit(1) })
} else {
  const port = Number(process.env.PORT ?? 8787)
  const demoUser = demo && process.env.VELOMAC_DEMO_USER && process.env.VELOMAC_DEMO_PASSWORD
    ? { username: process.env.VELOMAC_DEMO_USER, password: process.env.VELOMAC_DEMO_PASSWORD } : undefined
  const app = createVelomacServer({ dataDir, version, demo, demoUser, trustProxy: process.env.VELOMAC_TRUST_PROXY === '1' })
  app.server.listen(port, process.env.HOST ?? '0.0.0.0', () => console.log(`Velomac API ${version} na porta ${port} (dados em ${dataDir}${demo ? ', DEMONSTRAÇÃO' : ''})`))
  const stop = () => { void app.close().then(() => process.exit(0)) }
  process.on('SIGTERM', stop); process.on('SIGINT', stop)
}
