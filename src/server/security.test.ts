import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

// Os módulos abaixo só existem no servidor do Next e/ou falam com o banco: aqui entram simulados.
vi.mock('server-only', () => ({}))
vi.mock('next/headers', () => ({ cookies: vi.fn(), headers: vi.fn() }))
const client = vi.hoisted(() => ({ query: vi.fn() }))
const db = vi.hoisted(() => ({
  query: vi.fn(),
  queryOne: vi.fn(),
  withTransaction: vi.fn(),
  PG_UNIQUE_VIOLATION: '23505',
}))
vi.mock('./db', () => db)

beforeAll(() => {
  process.env.DATABASE_URL = 'postgres://x:x@localhost:5432/x'
  process.env.JWT_SECRET = 'segredo-de-teste-com-mais-de-32-caracteres-ok'
})

beforeEach(() => {
  db.query.mockReset().mockResolvedValue([])
  db.queryOne.mockReset()
  client.query.mockReset()
  db.withTransaction.mockReset().mockImplementation(async (fn: (c: typeof client) => unknown) => fn(client))
})

/* ---------------- IP do cliente (X-Forwarded-For) ---------------- */

describe('pickClientIp', () => {
  it('com 1 proxy de confiança lê o ÚLTIMO item: o começo da lista é o cliente quem escreve', async () => {
    const { pickClientIp } = await import('./request')
    // o cliente mandou "1.1.1.1" para se passar por outro; o proxy acrescentou o endereço real no fim
    expect(pickClientIp('1.1.1.1, 203.0.113.9', null, 1)).toBe('203.0.113.9')
    expect(pickClientIp('203.0.113.9', null, 1)).toBe('203.0.113.9')
  })
  it('com 2 proxies lê o penúltimo', async () => {
    const { pickClientIp } = await import('./request')
    expect(pickClientIp('9.9.9.9, 203.0.113.9, 10.0.0.2', null, 2)).toBe('203.0.113.9')
  })
  it('sem proxy (0) ignora os cabeçalhos: qualquer um os forjaria', async () => {
    const { pickClientIp, UNKNOWN_IP } = await import('./request')
    expect(pickClientIp('203.0.113.9', '203.0.113.9', 0)).toBe(UNKNOWN_IP)
  })
  it('lista menor que o número de proxies, ausente ou que não é IP cai no balde comum', async () => {
    const { pickClientIp, UNKNOWN_IP } = await import('./request')
    expect(pickClientIp('203.0.113.9', null, 2)).toBe(UNKNOWN_IP)
    expect(pickClientIp(null, null, 1)).toBe(UNKNOWN_IP)
    expect(pickClientIp('nao-e-ip', null, 1)).toBe(UNKNOWN_IP)
    expect(pickClientIp("1.1.1.1'; drop table x;--", null, 1)).toBe(UNKNOWN_IP)
  })
  it('usa X-Real-IP só quando não há X-Forwarded-For', async () => {
    const { pickClientIp } = await import('./request')
    expect(pickClientIp(null, '198.51.100.7', 1)).toBe('198.51.100.7')
    expect(pickClientIp('203.0.113.9', '198.51.100.7', 1)).toBe('203.0.113.9')
  })
  it('aceita IPv6', async () => {
    const { pickClientIp } = await import('./request')
    expect(pickClientIp('2001:db8::1', null, 1)).toBe('2001:db8::1')
  })
})

/* ---------------- Canal seguro para o login ---------------- */

describe('isSecureTransport', () => {
  it('aceita HTTPS avisado pelo proxy (primeiro valor) e localhost em http', async () => {
    const { isSecureTransport } = await import('./request')
    expect(isSecureTransport('exemplo.com.br', 'https')).toBe(true)
    expect(isSecureTransport('192.168.0.10:8443', 'https,http')).toBe(true)
    expect(isSecureTransport('localhost:3000', null)).toBe(true)
    expect(isSecureTransport('127.0.0.1:3000', null)).toBe(true)
    expect(isSecureTransport('[::1]:3000', null)).toBe(true)
    expect(isSecureTransport('app.localhost:3000', null)).toBe(true)
  })
  it('recusa http em qualquer outro endereço (IP da rede, domínio, host ausente)', async () => {
    const { isSecureTransport } = await import('./request')
    expect(isSecureTransport('192.168.0.10:3000', null)).toBe(false)
    expect(isSecureTransport('192.168.0.10:3000', 'http')).toBe(false)
    expect(isSecureTransport('exemplo.com.br', 'http')).toBe(false)
    expect(isSecureTransport(null, null)).toBe(false)
  })
  it('não se deixa enganar por nomes que apenas COMEÇAM com localhost/127', async () => {
    const { isSecureTransport } = await import('./request')
    expect(isSecureTransport('localhost.exemplo.com', null)).toBe(false)
    expect(isSecureTransport('127.0.0.1.exemplo.com', null)).toBe(false)
    expect(isSecureTransport('[::2]:3000', null)).toBe(false)
  })
})

/* ---------------- Limitador ---------------- */

describe('rateLimit', () => {
  afterEach(() => vi.useRealTimers())

  it('barra depois do limite, por chave, e libera quando a janela passa', async () => {
    vi.useFakeTimers()
    const { rateLimit } = await import('./rate-limit')
    expect(rateLimit('t1:a', 2, 1000)).toBe(true)
    expect(rateLimit('t1:a', 2, 1000)).toBe(true)
    expect(rateLimit('t1:a', 2, 1000)).toBe(false)
    expect(rateLimit('t1:b', 2, 1000)).toBe(true) // outra chave não é afetada
    vi.advanceTimersByTime(1001)
    expect(rateLimit('t1:a', 2, 1000)).toBe(true)
  })

  it('a limpeza respeita a janela de CADA chave: um limite de 24 h não é apagado por limites de 1 min', async () => {
    vi.useFakeTimers()
    const { rateLimit } = await import('./rate-limit')
    expect(rateLimit('t2:longo', 1, 24 * 3_600_000)).toBe(true)
    for (let i = 0; i < 10_000; i++) rateLimit(`t2:curto-a-${i}`, 1, 60_000)
    vi.advanceTimersByTime(120_000) // as chaves curtas vencem; a longa ainda vale
    for (let i = 0; i < 10_100; i++) rateLimit(`t2:curto-b-${i}`, 1, 60_000) // passa do teto e dispara a limpeza
    expect(rateLimit('t2:longo', 1, 24 * 3_600_000)).toBe(false)
  })

  it('tem teto de memória: chaves novas sem parar não fazem o mapa crescer sem limite', async () => {
    vi.useFakeTimers()
    const { rateLimit } = await import('./rate-limit')
    for (let i = 0; i < 30_000; i++) rateLimit(`t3:${i}`, 1, 3_600_000)
    const g = globalThis as unknown as { __chamaaiRateLimit: Map<string, unknown> }
    expect(g.__chamaaiRateLimit.size).toBeLessThanOrEqual(20_000)
  })
})

/* ---------------- JWT de dispositivo confiável ---------------- */

describe('JWT de dispositivo confiável', () => {
  const claims = { adminId: '3f1c2b4e-6a7d-4e8f-9a0b-1c2d3e4f5a6b', version: 2 }
  const inOneHour = () => new Date(Date.now() + 3_600_000)

  it('assina e verifica de volta', async () => {
    const { signDeviceTrustToken, verifyDeviceTrustToken } = await import('./jwt')
    expect(await verifyDeviceTrustToken(await signDeviceTrustToken(claims, inOneHour()))).toEqual(claims)
  })
  it('um token de SESSÃO não vale como dispositivo confiável, nem o contrário', async () => {
    const { signDeviceTrustToken, verifyDeviceTrustToken, signSessionToken, verifySessionToken } = await import('./jwt')
    const session = await signSessionToken({ ...claims, sessionId: 'abc' }, inOneHour())
    const trust = await signDeviceTrustToken(claims, inOneHour())
    expect(await verifyDeviceTrustToken(session)).toBeNull()
    expect(await verifySessionToken(trust)).toBeNull()
  })
  it('recusa expirado, adulterado e lixo', async () => {
    const { signDeviceTrustToken, verifyDeviceTrustToken } = await import('./jwt')
    expect(await verifyDeviceTrustToken(await signDeviceTrustToken(claims, new Date(Date.now() - 1000)))).toBeNull()
    const [h, p, s] = (await signDeviceTrustToken(claims, inOneHour())).split('.')
    const forged = Buffer.from(JSON.stringify({ sub: 'outro-admin', ver: 2 })).toString('base64url')
    expect(await verifyDeviceTrustToken(`${h}.${forged}.${s}`)).toBeNull()
    expect(p).toBeTruthy()
    expect(await verifyDeviceTrustToken('lixo')).toBeNull()
  })
})

/* ---------------- Bloqueio de conta: reserva atômica + dispositivo confiável ---------------- */

describe('authenticate: bloqueio por força bruta', () => {
  const PASSWORD = 'senha-certa-123'
  const ADMIN_ID = '3f1c2b4e-6a7d-4e8f-9a0b-1c2d3e4f5a6b'
  let hash: string

  beforeAll(async () => {
    const { hashPassword } = await import('./password')
    hash = await hashPassword(PASSWORD)
  })

  /** O banco devolve a linha do admin (já travada com FOR UPDATE) e aceita o UPDATE que conta a tentativa. */
  const withAdmin = (locked: boolean) =>
    client.query.mockResolvedValueOnce({ rows: [{ id: ADMIN_ID, password_hash: hash, token_version: 2, locked }] })
  const counted = () => client.query.mock.calls.filter((c) => String(c[0]).includes('failed_attempts'))
  const successUpdates = () => db.query.mock.calls.map((c) => String(c[0]))

  it('conta bloqueada recusa até a senha certa quando o navegador não é conhecido, sem mexer no bloqueio', async () => {
    const { authenticate } = await import('./auth')
    withAdmin(true)
    expect(await authenticate('a@b.com', PASSWORD)).toEqual({ ok: false, reason: 'locked' })
    expect(counted()).toHaveLength(0)
    expect(db.query).not.toHaveBeenCalled()
  })

  it('o dono (dispositivo confiável) entra mesmo com a conta bloqueada, e isso a destrava', async () => {
    const { authenticate } = await import('./auth')
    withAdmin(true)
    const res = await authenticate('a@b.com', PASSWORD, { adminId: ADMIN_ID, version: 2 })
    expect(res).toEqual({ ok: true, adminId: ADMIN_ID, version: 2 })
    expect(successUpdates().some((q) => q.includes('locked_until = null'))).toBe(true)
  })

  it('dispositivo confiável com a senha ERRADA não entra e não estende o bloqueio', async () => {
    const { authenticate } = await import('./auth')
    withAdmin(true)
    const res = await authenticate('a@b.com', 'senha-errada-999', { adminId: ADMIN_ID, version: 2 })
    expect(res).toEqual({ ok: false, reason: 'invalid' })
    expect(counted()).toHaveLength(0)
    expect(db.query).not.toHaveBeenCalled()
  })

  it('confiança de outra credencial (senha trocada) ou de outro admin não vale', async () => {
    const { authenticate } = await import('./auth')
    withAdmin(true)
    expect(await authenticate('a@b.com', PASSWORD, { adminId: ADMIN_ID, version: 1 })).toEqual({
      ok: false,
      reason: 'locked',
    })
    withAdmin(true)
    expect(await authenticate('a@b.com', PASSWORD, { adminId: 'outro-admin', version: 2 })).toEqual({
      ok: false,
      reason: 'locked',
    })
  })

  it('conta livre: a tentativa é contada ANTES de conferir a senha (na mesma transação que trava a linha)', async () => {
    const { authenticate } = await import('./auth')
    withAdmin(false)
    expect(await authenticate('a@b.com', 'senha-errada-999')).toEqual({ ok: false, reason: 'invalid' })
    expect(String(client.query.mock.calls[0]![0])).toContain('for update')
    expect(counted()).toHaveLength(1)
    expect(db.query).not.toHaveBeenCalled() // a falha já estava contada: nada mais a gravar
  })

  it('conta livre com a senha certa: conta, entra e zera o contador', async () => {
    const { authenticate } = await import('./auth')
    withAdmin(false)
    expect(await authenticate('a@b.com', PASSWORD)).toEqual({ ok: true, adminId: ADMIN_ID, version: 2 })
    expect(counted()).toHaveLength(1)
    expect(successUpdates().some((q) => q.includes('failed_attempts = 0'))).toBe(true)
  })

  it('e-mail inexistente também bloqueia após 5 tentativas (a resposta não revela se o e-mail existe)', async () => {
    const { authenticate } = await import('./auth')
    client.query.mockResolvedValue({ rows: [] }) // nenhum admin com esse e-mail
    const run = async (email: string, times: number) => {
      const out: string[] = []
      for (let i = 0; i < times; i++) {
        const r = await authenticate(email, 'qualquer-senha-1')
        out.push(r.ok ? 'ok' : r.reason)
      }
      return out
    }
    // Igual a um admin real: 5 respostas "inválido", depois "bloqueado".
    expect(await run('sequencia@x.com', 7)).toEqual([
      'invalid',
      'invalid',
      'invalid',
      'invalid',
      'invalid',
      'locked',
      'locked',
    ])
    // Cada e-mail tem a própria contagem.
    expect(await run('outro-ninguem@x.com', 1)).toEqual(['invalid'])
  }, 20_000)
})

/* ---------------- Contador de e-mail inexistente ---------------- */

describe('createAttemptTracker', () => {
  it('imita o bloqueio real: 5 tentativas, depois bloqueado pelo tempo todo, depois tentativas novas', async () => {
    const { createAttemptTracker } = await import('./lockout')
    const t = createAttemptTracker({ max: 5, lockMs: 900_000 })
    const out = Array.from({ length: 7 }, () => t.attempt('a@x.com', 1_000))
    expect(out).toEqual(['allowed', 'allowed', 'allowed', 'allowed', 'allowed', 'locked', 'locked'])
    expect(t.attempt('a@x.com', 1_000 + 899_999)).toBe('locked')
    expect(t.attempt('a@x.com', 1_000 + 900_000)).toBe('allowed') // passou o bloqueio
    expect(t.attempt('b@x.com', 1_000)).toBe('allowed') // outra chave não é afetada
  })
  it('tem teto de chaves', async () => {
    const { createAttemptTracker } = await import('./lockout')
    const t = createAttemptTracker({ max: 5, lockMs: 1000, maxKeys: 100 })
    for (let i = 0; i < 1_000; i++) t.attempt(`k${i}`)
    expect(t.size()).toBeLessThanOrEqual(100)
  })
})

/* ---------------- CSP ---------------- */

describe('buildCsp', () => {
  it('só roda script com o nonce da requisição: sem unsafe-inline nem unsafe-eval em produção', async () => {
    const { buildCsp } = await import('./csp')
    const csp = buildCsp('abc123==')
    const script = csp.split('; ').find((d) => d.startsWith('script-src'))!
    expect(script).toContain("'nonce-abc123=='")
    expect(script).toContain("'strict-dynamic'")
    expect(script).not.toContain('unsafe-inline')
    expect(script).not.toContain('unsafe-eval')
  })
  it('em desenvolvimento libera unsafe-eval (o React exige), e só aí', async () => {
    const { buildCsp } = await import('./csp')
    expect(buildCsp('n', true)).toContain("'unsafe-eval'")
    expect(buildCsp('n', false)).not.toContain("'unsafe-eval'")
  })
  it('fecha o resto: sem plugins, sem iframe de terceiros, <base> e formulários só do próprio site', async () => {
    const { buildCsp } = await import('./csp')
    const csp = buildCsp('n')
    for (const d of [
      "object-src 'none'",
      "frame-ancestors 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "default-src 'self'",
    ]) {
      expect(csp).toContain(d)
    }
    expect(csp).not.toContain('upgrade-insecure-requests') // quebraria o http://localhost
    expect(csp).not.toMatch(/https?:\/\//) // nenhuma origem externa liberada
  })
})

/* ---------------- Avaliações: teto por prestador ---------------- */

describe('insertReview: teto por prestador', () => {
  const review = {
    providerId: '3f1c2b4e-6a7d-4e8f-9a0b-1c2d3e4f5a6b',
    author: 'Ana',
    stars: 5,
    comment: null,
    deviceId: 'aparelho-123',
  }

  it('recusa ("busy") quando o prestador já recebeu o máximo na última hora, sem nem tentar inserir', async () => {
    const { insertReview, MAX_REVIEWS_PER_PROVIDER_HOUR } = await import('./mutations')
    db.queryOne.mockResolvedValueOnce({ n: MAX_REVIEWS_PER_PROVIDER_HOUR })
    expect(await insertReview(review)).toBe('busy')
    expect(db.queryOne).toHaveBeenCalledTimes(1)
  })

  it('abaixo do teto, publica normalmente', async () => {
    const { insertReview } = await import('./mutations')
    db.queryOne.mockResolvedValueOnce({ n: 4 }).mockResolvedValueOnce({ id: 'novo' })
    expect(await insertReview(review)).toBe('created')
  })

  it('aparelho repetido continua "duplicate"', async () => {
    const { insertReview } = await import('./mutations')
    db.queryOne
      .mockResolvedValueOnce({ n: 0 })
      .mockRejectedValueOnce(Object.assign(new Error('dup'), { code: '23505' }))
    expect(await insertReview(review)).toBe('duplicate')
  })
})
