import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

/*
 * Um padrão do .vercelignore sem "/" no início vale para QUALQUER pasta do projeto. `uploads` (pensado para a pasta de
 * fotos da raiz) apagou src/app/uploads do deploy: a rota das fotos sumiu e o site não mostrava nenhuma foto, sem
 * nenhum erro de build. Estes testes garantem que todo padrão é ancorado na raiz.
 */

const root = path.resolve(__dirname, '../..')
const patterns = readFileSync(path.join(root, '.vercelignore'), 'utf8')
  .split('\n')
  .map((l) => l.trim())
  .filter((l) => l && !l.startsWith('#'))

/** Nomes de arquivos e pastas que o app precisa levar para a Vercel (tudo em src/, public/, db/ e scripts/). */
function namesUnder(dir: string): Set<string> {
  const names = new Set<string>()
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      names.add(e.name)
      if (e.isDirectory()) walk(path.join(d, e.name))
    }
  }
  walk(dir)
  return names
}

describe('.vercelignore', () => {
  it('todo padrão é ancorado na raiz', () => {
    const loose = patterns.filter((p) => !p.replace(/^!/, '').startsWith('/'))
    expect(loose, 'padrões sem "/" no início pegam pastas de qualquer nível').toEqual([])
  })

  it('não bate com nada do código que vai para o deploy', () => {
    const shipped = new Set<string>()
    for (const dir of ['src', 'public', 'db', 'scripts']) {
      try {
        for (const n of namesUnder(path.join(root, dir))) shipped.add(n)
      } catch {
        // pasta inexistente: nada a conferir
      }
    }
    const hits = patterns
      .filter((p) => !p.startsWith('!') && !p.startsWith('/')) // ancorado só pega a raiz: não há risco
      .filter((name) => !name.includes('*') && shipped.has(name))
    expect(hits).toEqual([])
  })

  it('a rota das fotos continua existindo no código (se mudar de lugar, revise o teste acima)', () => {
    expect(namesUnder(path.join(root, 'src/app')).has('uploads')).toBe(true)
  })
})
