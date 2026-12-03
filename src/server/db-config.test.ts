import { describe, expect, it } from 'vitest'
import { buildPoolConfig } from './db-config'

const SUPABASE = 'postgres://chamaai_app.abcdefgh:s3nha@aws-0-sa-east-1.pooler.supabase.com:6543/postgres'
const LOCAL = 'postgres://chamaai:senha@localhost:5432/chamaai'
const CA = '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----'

describe('buildPoolConfig: SSL', () => {
  it('banco local ou do Docker: sem SSL', () => {
    expect(buildPoolConfig(LOCAL, {}).ssl).toBe(false)
    expect(buildPoolConfig('postgres://u:p@db:5432/x', {}).ssl).toBe(false)
  })

  it('host do Supabase: criptografa por padrão, sem conferir o certificado (o pooler usa uma CA própria)', () => {
    expect(buildPoolConfig(SUPABASE, {}).ssl).toEqual({ rejectUnauthorized: false })
    expect(buildPoolConfig('postgres://u:p@db.abcdefgh.supabase.co:5432/postgres', {}).ssl).toEqual({
      rejectUnauthorized: false,
    })
  })

  it('com o certificado raiz configurado, passa a CONFERIR o servidor', () => {
    expect(buildPoolConfig(SUPABASE, { DATABASE_SSL_CA: CA }).ssl).toEqual({ rejectUnauthorized: true, ca: CA })
  })

  it('aceita o PEM numa linha só, com \\n literais (como fica numa variável de ambiente)', () => {
    const oneLine = CA.replaceAll('\n', '\\n')
    expect(buildPoolConfig(SUPABASE, { DATABASE_SSL_CA: oneLine }).ssl).toEqual({ rejectUnauthorized: true, ca: CA })
  })

  it('DATABASE_SSL manda mais que a detecção', () => {
    expect(buildPoolConfig(SUPABASE, { DATABASE_SSL: 'disable' }).ssl).toBe(false)
    expect(buildPoolConfig(LOCAL, { DATABASE_SSL: 'require' }).ssl).toEqual({ rejectUnauthorized: false })
    expect(buildPoolConfig(LOCAL, { DATABASE_SSL: 'verify' }).ssl).toEqual({ rejectUnauthorized: true, ca: undefined })
  })

  it('valor inválido de DATABASE_SSL é recusado, em vez de cair num padrão', () => {
    expect(() => buildPoolConfig(LOCAL, { DATABASE_SSL: 'talvez' })).toThrow()
  })

  it('sslmode na URL ativa o SSL, e é removido: senão o `pg` o leria DE NOVO e sobrescreveria o objeto ssl', () => {
    const cfg = buildPoolConfig('postgres://u:p@meu-host.exemplo.com:5432/x?sslmode=require&supa=base-pooler.x', {})
    expect(cfg.ssl).toEqual({ rejectUnauthorized: false })
    expect(cfg.connectionString).not.toContain('sslmode')
    expect(cfg.connectionString).toContain('supa=base-pooler.x') // o resto da URL fica
    expect(buildPoolConfig('postgres://u:p@h:5432/x?sslmode=disable', {}).ssl).toBe(false)
  })

  it('não perde usuário (com o sufixo do projeto), senha com escape, porta e banco', () => {
    const cfg = buildPoolConfig(
      'postgres://chamaai_app.abcdefgh:p%40ss%2Fw@aws-0.pooler.supabase.com:6543/postgres',
      {},
    )
    const u = new URL(cfg.connectionString!)
    expect(u.username).toBe('chamaai_app.abcdefgh')
    expect(decodeURIComponent(u.password)).toBe('p@ss/w')
    expect(u.port).toBe('6543')
    expect(u.pathname).toBe('/postgres')
  })
})

describe('buildPoolConfig: pool', () => {
  it('fora da Vercel: 10 conexões; na Vercel: 5 e ociosas fechadas logo (são muitas instâncias)', () => {
    expect(buildPoolConfig(LOCAL, {})).toMatchObject({ max: 10, idleTimeoutMillis: 30_000 })
    expect(buildPoolConfig(LOCAL, { VERCEL: '1' })).toMatchObject({ max: 5, idleTimeoutMillis: 5_000 })
  })

  it('DB_POOL_MAX troca o padrão, e valores absurdos são recusados', () => {
    expect(buildPoolConfig(LOCAL, { DB_POOL_MAX: '3' }).max).toBe(3)
    expect(() => buildPoolConfig(LOCAL, { DB_POOL_MAX: '0' })).toThrow()
    expect(() => buildPoolConfig(LOCAL, { DB_POOL_MAX: '500' })).toThrow()
    expect(() => buildPoolConfig(LOCAL, { DB_POOL_MAX: 'muitas' })).toThrow()
  })

  it('banco fora do ar não deixa a requisição pendurada para sempre', () => {
    expect(buildPoolConfig(LOCAL, {}).connectionTimeoutMillis).toBe(10_000)
  })
})
