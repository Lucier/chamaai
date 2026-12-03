import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import config from '../../next.config'
import {
  MAX_PHOTO_BYTES,
  MAX_PHOTO_PICK_BYTES,
  MAX_PHOTOS,
  MAX_REGISTER_BODY_BYTES,
  VERCEL_BODY_LIMIT_BYTES,
} from './constants'

/* Os limites de envio vivem em lugares que precisam andar juntos: as constantes das fotos, o limite do cadastro
   (POST /api/cadastro), o `bodySizeLimit` das Server Actions (next.config.ts) e os `max_size` do proxy
   (deploy/Caddyfile). Se alguém aumentar a foto e esquecer os outros, o cadastro válido passa a falhar com um erro
   opaco: estes testes pegam isso. */

const KIB = 1024
const MIB = 1024 * KIB
const caddyfile = readFileSync('deploy/Caddyfile', 'utf8')

/** Como o Next (pacote `bytes`) lê "100kb"/"9mb": múltiplos de 1024. */
function nextBytes(v: unknown): number {
  const m = /^(\d+(?:\.\d+)?)(kb|mb)$/i.exec(String(v))
  expect(m, `bodySizeLimit "${String(v)}" precisa estar em kb ou mb`).not.toBeNull()
  return Number(m![1]) * (m![2]!.toLowerCase() === 'kb' ? KIB : MIB)
}
const actionLimit = nextBytes(config.experimental?.serverActions?.bodySizeLimit)

/** No Caddy "KB"/"MB" são potências de 1000. */
function caddyMax(matcher: string, unit: 'KB' | 'MB'): number {
  const m = new RegExp(`request_body\\s+@${matcher}\\s*\\{\\s*max_size\\s+(\\d+)${unit}`).exec(caddyfile)
  expect(m, `deploy/Caddyfile precisa ter request_body @${matcher} { max_size <n>${unit} }`).not.toBeNull()
  return Number(m![1]) * (unit === 'KB' ? 1000 : 1_000_000)
}

describe('limite do cadastro (POST /api/cadastro)', () => {
  it('cobre o maior cadastro válido: todas as fotos no teto + folga para os campos', () => {
    expect(MAX_REGISTER_BODY_BYTES).toBeGreaterThanOrEqual(MAX_PHOTOS * MAX_PHOTO_BYTES + 32 * KIB)
  })
  it('não aceita muito mais do que o necessário (no máximo 1 MiB de folga)', () => {
    expect(MAX_REGISTER_BODY_BYTES).toBeLessThanOrEqual(MAX_PHOTOS * MAX_PHOTO_BYTES + MIB)
  })
  it('o max_size do Caddy para /api/cadastro é um pouco maior (o app dá a resposta precisa)', () => {
    expect(caddyMax('cadastro', 'MB')).toBeGreaterThan(MAX_REGISTER_BODY_BYTES)
  })
})

describe('limite de corpo das funções da Vercel', () => {
  it('o cadastro com todas as fotos cabe em UMA requisição (acima de 4,5 MB a Vercel responde 413 antes do app)', () => {
    expect(MAX_REGISTER_BODY_BYTES).toBeLessThan(VERCEL_BODY_LIMIT_BYTES)
  })
  it('o proxy do Docker (Caddy) não é mais folgado que a Vercel por engano: também fica abaixo de 5 MB', () => {
    expect(caddyMax('cadastro', 'MB')).toBeLessThanOrEqual(5_000_000)
  })
})

describe('limite das Server Actions (todo o resto)', () => {
  it('é pequeno: o upload de fotos NÃO passa por elas (o Next só tem um limite para todas)', () => {
    expect(actionLimit).toBeLessThanOrEqual(MIB)
    expect(actionLimit).toBeLessThan(MAX_PHOTO_BYTES)
  })
  it('ainda cabe a maior action legítima (texto de 1000 caracteres, até 4 bytes cada, mais folga)', () => {
    expect(actionLimit).toBeGreaterThanOrEqual(32 * KIB)
  })
  it('o max_size do Caddy para o resto do site é um pouco maior que o limite do Next, e também pequeno', () => {
    const edge = caddyMax('outros', 'KB')
    expect(edge).toBeGreaterThan(actionLimit)
    expect(edge).toBeLessThanOrEqual(MIB)
  })
})

describe('fotos', () => {
  it('a foto crua aceita no navegador é bem maior que o resultado enviado (ela é reduzida antes)', () => {
    expect(MAX_PHOTO_PICK_BYTES).toBeGreaterThan(MAX_PHOTO_BYTES)
  })
})
