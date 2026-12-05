import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Os módulos abaixo só existem no servidor do Next e/ou falam com o banco: aqui entram simulados.
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
const botid = vi.hoisted(() => ({ checkBotId: vi.fn() }))
vi.mock('botid/server', () => botid)
const auth = vi.hoisted(() => ({
  changeAdminPassword: vi.fn(),
  getAdmin: vi.fn(),
  getOrCreateDeviceId: vi.fn(),
  isSecureConnection: vi.fn(),
  loginAdmin: vi.fn(),
  logoutAdmin: vi.fn(),
  logoutEverywhere: vi.fn(),
}))
vi.mock('@/server/auth', () => auth)
const mutations = vi.hoisted(() => ({ insertProvider: vi.fn(), insertQuote: vi.fn(), insertReview: vi.fn() }))
vi.mock('@/server/mutations', () => mutations)
const limiter = vi.hoisted(() => ({
  clientIp: vi.fn(),
  rateLimit: vi.fn(),
  TOO_MANY: 'Muitas tentativas em pouco tempo.',
}))
vi.mock('@/server/rate-limit', () => limiter)
vi.mock('@/server/uploads', () => ({
  checkPhotoFiles: vi.fn(() => null),
  removePhotos: vi.fn(),
  savePhotos: vi.fn(),
  UploadError: class UploadError extends Error {},
}))

const UUID = '0b9d5f64-3b0e-4d4e-9d63-7d1f4f2d3a11'

beforeEach(() => {
  vi.stubEnv('VERCEL', '1')
  botid.checkBotId.mockReset().mockResolvedValue({ isBot: false })
  auth.isSecureConnection.mockReset().mockResolvedValue(true)
  auth.loginAdmin.mockReset()
  mutations.insertProvider.mockReset()
  mutations.insertQuote.mockReset()
  mutations.insertReview.mockReset()
  limiter.clientIp.mockReset().mockResolvedValue('203.0.113.9')
  limiter.rateLimit.mockReset().mockResolvedValue(true)
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('isBot', () => {
  it('fora da Vercel nem consulta o BotID (ele não funciona em next start nem no Docker)', async () => {
    vi.stubEnv('VERCEL', '')
    const { isBot } = await import('./bot')
    expect(await isBot()).toBe(false)
    expect(botid.checkBotId).not.toHaveBeenCalled()
  })

  it('na Vercel devolve o veredito do BotID', async () => {
    const { isBot } = await import('./bot')
    botid.checkBotId.mockResolvedValueOnce({ isBot: true })
    expect(await isBot()).toBe(true)
    botid.checkBotId.mockResolvedValueOnce({ isBot: false })
    expect(await isBot()).toBe(false)
  })

  it('se o BotID falhar, a requisição passa e o erro vai para o log (os outros limites continuam)', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const { isBot } = await import('./bot')
    botid.checkBotId.mockRejectedValueOnce(new Error('VERCEL_OIDC_TOKEN is not set'))
    expect(await isBot()).toBe(false)
    expect(log).toHaveBeenCalled()
    log.mockRestore()
  })
})

describe('BotID no navegador só liga quando o build é da Vercel', () => {
  // Fora da Vercel o script do desafio não existe e o fetch instrumentado trava: cadastro, login, avaliação e orçamento
  // ficariam em "Enviando…" (visto num `next start` local). Estes testes travam o desenho que evita isso.
  it('instrumentation-client.ts só chama initBotId atrás de BOTID_ENABLED', async () => {
    const { readFileSync } = await import('node:fs')
    const src = readFileSync('src/instrumentation-client.ts', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
    expect(src).toMatch(/if \(process\.env\.BOTID_ENABLED === 'true'\) \{\s*initBotId\(/)
    expect(src.match(/initBotId\(/g)).toHaveLength(1)
  })

  it('next.config.ts liga BOTID_ENABLED só quando VERCEL existe no build', async () => {
    const { readFileSync } = await import('node:fs')
    expect(readFileSync('next.config.ts', 'utf8')).toMatch(
      /env:\s*\{\s*BOTID_ENABLED:\s*process\.env\.VERCEL \? 'true' : 'false'\s*\}/,
    )
  })
})

describe('envios públicos recusam robôs antes de qualquer trabalho', () => {
  const bot = () => botid.checkBotId.mockResolvedValue({ isBot: true })

  it('POST /api/cadastro responde 403, sem tocar no limitador nem no banco', async () => {
    bot()
    const { POST } = await import('@/app/api/cadastro/route')
    const res = await POST(
      new Request('https://chama.test/api/cadastro', {
        method: 'POST',
        headers: {
          origin: 'https://chama.test',
          host: 'chama.test',
          'content-type': 'multipart/form-data; boundary=x',
        },
        body: '--x--',
      }),
    )
    expect(res.status).toBe(403)
    expect(await res.json()).toMatchObject({ ok: false })
    expect(limiter.rateLimit).not.toHaveBeenCalled()
    expect(mutations.insertProvider).not.toHaveBeenCalled()
  })

  it('com gente de verdade, o cadastro segue para os limites normais (aqui: limite estourado = 429)', async () => {
    limiter.rateLimit.mockResolvedValue(false)
    const { POST } = await import('@/app/api/cadastro/route')
    const res = await POST(
      new Request('https://chama.test/api/cadastro', {
        method: 'POST',
        headers: {
          origin: 'https://chama.test',
          host: 'chama.test',
          'content-type': 'multipart/form-data; boundary=x',
        },
        body: '--x--',
      }),
    )
    expect(res.status).toBe(429)
  })

  it('login não confere senha nenhuma', async () => {
    bot()
    const { login } = await import('@/actions/admin')
    const res = await login({ email: 'admin@exemplo.com', password: 'qualquer-senha-123' })
    expect(res).toMatchObject({ ok: false })
    expect(auth.loginAdmin).not.toHaveBeenCalled()
    expect(limiter.rateLimit).not.toHaveBeenCalled()
  })

  it('avaliação e pedido de orçamento não gravam nada', async () => {
    bot()
    const { submitQuote, submitReview } = await import('@/actions/engagement')
    expect(await submitReview({ providerId: UUID, stars: 5, author: 'Maria', comment: '' })).toMatchObject({
      ok: false,
    })
    expect(
      await submitQuote({
        providerId: UUID,
        clientName: 'Maria',
        clientPhone: '',
        neighborhood: 'Centro',
        preferredWhen: 'Hoje',
        details: 'Preciso de um orçamento.',
      }),
    ).toMatchObject({ ok: false })
    expect(mutations.insertReview).not.toHaveBeenCalled()
    expect(mutations.insertQuote).not.toHaveBeenCalled()
    expect(limiter.rateLimit).not.toHaveBeenCalled()
  })
})
