import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { quoteSchema } from '@/lib/schemas'

// Os módulos abaixo só existem no servidor do Next e/ou falam com o banco: aqui entram simulados.
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/server/auth', () => ({ getOrCreateDeviceId: vi.fn() }))
vi.mock('@/server/bot', () => ({ BOT_BLOCKED: 'bot', isBot: vi.fn().mockResolvedValue(false) }))
const mutations = vi.hoisted(() => ({ insertQuote: vi.fn(), insertReview: vi.fn() }))
vi.mock('@/server/mutations', () => mutations)
vi.mock('@/server/rate-limit', () => ({
  clientIp: vi.fn().mockResolvedValue('203.0.113.9'),
  rateLimit: vi.fn().mockResolvedValue(true),
  TOO_MANY: 'Muitas tentativas em pouco tempo.',
}))

const UUID = '0b9d5f64-3b0e-4d4e-9d63-7d1f4f2d3a11'
// O que o formulário do perfil tem em mãos: texto cru, com o telefone (opcional) vazio.
const raw = {
  providerId: UUID,
  clientName: 'Maria',
  clientPhone: '',
  neighborhood: 'Centro',
  preferredWhen: 'O quanto antes',
  details: 'Preciso de um orçamento para o conserto.',
}

beforeEach(() => {
  mutations.insertQuote.mockReset().mockResolvedValue(true)
})

describe('pedido de orçamento: a cópia chega ao admin', () => {
  it('sem telefone (campo opcional) o pedido é gravado, com clientPhone = null', async () => {
    const { submitQuote } = await import('@/actions/engagement')
    expect(await submitQuote(raw)).toEqual({ ok: true })
    expect(mutations.insertQuote).toHaveBeenCalledWith(expect.objectContaining({ clientPhone: null }))
  })

  it('com telefone, grava o telefone', async () => {
    const { submitQuote } = await import('@/actions/engagement')
    expect(await submitQuote({ ...raw, clientPhone: '(89) 99999-9999' })).toEqual({ ok: true })
    expect(mutations.insertQuote).toHaveBeenCalledWith(expect.objectContaining({ clientPhone: '(89) 99999-9999' }))
  })

  it('o resultado do schema NÃO é uma entrada válida (por isso o cliente manda o texto cru)', async () => {
    // Era o bug: o formulário mandava `parsed.data` (telefone vazio virou null) e o servidor, ao revalidar, recusava
    // com "expected string, received null". Este teste trava o fato; o próximo, o cuidado.
    const parsed = quoteSchema.parse(raw)
    expect(parsed.clientPhone).toBeNull()
    expect(quoteSchema.safeParse(parsed).success).toBe(false)
    const { submitQuote } = await import('@/actions/engagement')
    expect(await submitQuote(parsed)).toMatchObject({ ok: false, fieldErrors: { clientPhone: expect.any(String) } })
    expect(mutations.insertQuote).not.toHaveBeenCalled()
  })

  it('o formulário do perfil manda a entrada crua para o servidor, não o resultado do schema', () => {
    const src = readFileSync('src/components/profile/profile-actions.tsx', 'utf8')
    expect(src).toMatch(/submitQuote\(input\)/)
    expect(src).not.toMatch(/submitQuote\(q\)|submitQuote\(parsed/)
  })
})
