import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

/*
 * Fronteira entre navegador e servidor. Segredos (JWT_SECRET, chave do Supabase, senha do banco) só existem no
 * servidor porque o código que os lê nunca vai para o pacote do navegador. Estes testes travam esse desenho.
 */

const SRC = path.resolve(__dirname, '..')
const files = (readdirSync(SRC, { recursive: true }) as string[])
  .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f))
  .map((f) => ({ rel: f.split(path.sep).join('/'), text: readFileSync(path.join(SRC, f), 'utf8') }))

describe('componentes de navegador', () => {
  const client = files.filter((f) => /^['"]use client['"]/m.test(f.text))

  it('existem componentes de cliente (o teste está olhando para os arquivos certos)', () => {
    expect(client.length).toBeGreaterThan(5)
  })

  it('nenhum importa código de src/server (importar actions/ é permitido: é a ponte chamável pelo navegador)', () => {
    const offenders = client
      .filter((f) => /from\s+['"](?:@\/server\/|(?:\.\.?\/)+server\/)/.test(f.text))
      .map((f) => f.rel)
    expect(offenders).toEqual([])
  })
})

describe('src/server', () => {
  /** Sem `import 'server-only'` de propósito. Cada um tem um motivo; novo arquivo aqui precisa de um também. */
  const WITHOUT_SERVER_ONLY: Record<string, string> = {
    'server/db.ts':
      'scripts/ (db:migrate, db:app-role, db:seed, admin:create) rodam com tsx, fora do Next, e importam este arquivo',
    'server/env.ts': 'é importado por db.ts',
    'server/db-config.ts': 'é importado por db.ts',
    'server/password.ts': 'scripts/create-admin.ts usa o hash de senha',
    'server/request.ts': 'funções puras, sem segredo, testadas à parte',
    'server/csp.ts': 'função pura, usada pelo proxy.ts',
  }

  const serverFiles = files.filter((f) => f.rel.startsWith('server/'))

  it('todo arquivo tem `import "server-only"`, exceto os listados acima', () => {
    const missing = serverFiles
      .filter((f) => !/^import\s+['"]server-only['"]/m.test(f.text) && !(f.rel in WITHOUT_SERVER_ONLY))
      .map((f) => f.rel)
    expect(missing).toEqual([])
  })

  it('a lista de exceções não ficou com arquivos que já não existem ou que já têm server-only', () => {
    const stale = Object.keys(WITHOUT_SERVER_ONLY).filter((rel) => {
      const f = serverFiles.find((x) => x.rel === rel)
      return !f || /^import\s+['"]server-only['"]/m.test(f.text)
    })
    expect(stale).toEqual([])
  })
})
