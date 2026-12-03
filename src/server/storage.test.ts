import { mkdtemp, rm } from 'node:fs/promises'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const ID = '3f1c2b4e-6a7d-4e8f-9a0b-1c2d3e4f5a6b'
const KEY = `prestadores/${ID}/1-1700000000000.jpg`
const BYTES = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4])

const ENV_KEYS = [
  'STORAGE_DRIVER',
  'VERCEL',
  'SUPABASE_URL',
  'SUPABASE_SERVICE_ROLE_KEY',
  'SUPABASE_STORAGE_BUCKET',
  'UPLOAD_DIR',
  'DATABASE_URL',
]
const savedEnv: Record<string, string | undefined> = {}
beforeAll(() => {
  for (const k of ENV_KEYS) savedEnv[k] = process.env[k]
})
afterAll(() => {
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k]
    else process.env[k] = savedEnv[k]
  }
})
beforeEach(() => {
  for (const k of ENV_KEYS) delete process.env[k]
  process.env.DATABASE_URL = 'postgres://x:x@localhost:5432/x'
  vi.resetModules() // getStorage() guarda o driver escolhido: cada teste começa do zero
})

/* ---------------- Supabase: o cliente OFICIAL conversando com um servidor de mentira ---------------- */

/** Imita os três endpoints do Storage que o app usa (formato observado no cliente @supabase/supabase-js). */
function fakeSupabase() {
  const objects = new Map<string, { data: Buffer; contentType: string }>()
  const requests: { method: string; url: string; headers: http.IncomingHttpHeaders }[] = []
  let failWith: number | null = null
  let notFoundAs400 = false

  const json = (res: http.ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, { 'content-type': 'application/json' })
    res.end(JSON.stringify(body))
  }
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => chunks.push(c))
    req.on('end', () => {
      requests.push({ method: req.method!, url: req.url!, headers: req.headers })
      const body = Buffer.concat(chunks)
      if (!req.headers.apikey)
        return json(res, 401, { statusCode: '401', error: 'Unauthorized', message: 'No API key' })
      if (failWith)
        return json(res, failWith, { statusCode: String(failWith), error: 'boom', message: 'falha do servidor' })

      const m = /^\/storage\/v1\/object\/([^/]+)(?:\/(.+))?$/.exec(req.url!)
      if (!m) return json(res, 404, { statusCode: '404', error: 'not_found', message: 'rota desconhecida' })
      const [, bucket, key] = m
      const id = `${bucket}/${key}`
      if (req.method === 'POST' && key) {
        if (objects.has(id))
          return json(res, 409, { statusCode: '409', error: 'Duplicate', message: 'The resource already exists' })
        objects.set(id, { data: body, contentType: String(req.headers['content-type']) })
        return json(res, 200, { Key: id })
      }
      if (req.method === 'GET' && key) {
        const o = objects.get(id)
        if (!o) {
          return json(res, notFoundAs400 ? 400 : 404, {
            statusCode: '404',
            error: 'not_found',
            message: 'Object not found',
          })
        }
        res.writeHead(200, { 'content-type': o.contentType })
        return res.end(o.data)
      }
      if (req.method === 'DELETE' && !key) {
        const { prefixes } = JSON.parse(body.toString()) as { prefixes: string[] }
        for (const p of prefixes) objects.delete(`${bucket}/${p}`)
        return json(res, 200, [])
      }
      json(res, 404, { statusCode: '404', error: 'not_found', message: 'rota desconhecida' })
    })
  })
  return {
    objects,
    requests,
    failWith: (s: number | null) => (failWith = s),
    notFoundAs400: (v: boolean) => (notFoundAs400 = v),
    start: () =>
      new Promise<string>((r) =>
        server.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)),
      ),
    stop: () => new Promise<void>((r) => server.close(() => r())),
  }
}

describe('driver supabase (cliente oficial contra um Storage de mentira)', () => {
  const fake = fakeSupabase()
  let url = ''
  beforeAll(async () => void (url = await fake.start()))
  afterAll(() => fake.stop())
  beforeEach(() => {
    fake.objects.clear()
    fake.requests.length = 0
    fake.failWith(null)
    fake.notFoundAs400(false)
    process.env.STORAGE_DRIVER = 'supabase'
    process.env.SUPABASE_URL = url
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'sb_secret_chave-de-teste-com-mais-de-20-caracteres'
  })

  it('grava, lê de volta com o tipo certo e apaga, no bucket privado "prestadores"', async () => {
    const { getStorage } = await import('./storage')
    const s = getStorage()
    await s.put(KEY, BYTES, 'image/jpeg')
    expect(fake.objects.get(`prestadores/${KEY}`)?.data.equals(BYTES)).toBe(true)

    const got = await s.get(KEY)
    expect(got?.contentType).toBe('image/jpeg')
    expect(got?.data.equals(BYTES)).toBe(true)

    await s.remove([KEY])
    expect(fake.objects.size).toBe(0)
    expect(await s.get(KEY)).toBeNull()
  })

  it('envia a chave de servidor no cabeçalho apikey e nunca sobrescreve (x-upsert: false)', async () => {
    const { getStorage } = await import('./storage')
    await getStorage().put(KEY, BYTES, 'image/jpeg')
    const post = fake.requests.find((r) => r.method === 'POST')!
    expect(post.headers.apikey).toBe(process.env.SUPABASE_SERVICE_ROLE_KEY)
    expect(post.headers['x-upsert']).toBe('false')
    expect(post.headers['content-type']).toBe('image/jpeg')
  })

  it('usa o bucket de SUPABASE_STORAGE_BUCKET quando definido', async () => {
    process.env.SUPABASE_STORAGE_BUCKET = 'outro-bucket'
    const { getStorage } = await import('./storage')
    await getStorage().put(KEY, BYTES, 'image/jpeg')
    expect([...fake.objects.keys()]).toEqual([`outro-bucket/${KEY}`])
  })

  it('foto inexistente é null, tanto com 404 quanto com o 400 + statusCode "404" que o Storage costuma devolver', async () => {
    const { getStorage } = await import('./storage')
    expect(await getStorage().get(KEY)).toBeNull()
    fake.notFoundAs400(true)
    expect(await getStorage().get(KEY)).toBeNull()
  })

  it('NÃO esconde falha do servidor como "não encontrado": a exceção sobe', async () => {
    const { getStorage } = await import('./storage')
    fake.failWith(500)
    await expect(getStorage().get(KEY)).rejects.toThrow(/Supabase Storage/)
    await expect(getStorage().put(KEY, BYTES, 'image/jpeg')).rejects.toThrow(/Supabase Storage/)
  })

  it('chave repetida não sobrescreve a foto existente', async () => {
    const { getStorage } = await import('./storage')
    await getStorage().put(KEY, BYTES, 'image/jpeg')
    await expect(getStorage().put(KEY, Buffer.from('outra'), 'image/jpeg')).rejects.toThrow(/already exists/)
    expect(fake.objects.get(`prestadores/${KEY}`)?.data.equals(BYTES)).toBe(true)
  })

  it('chave malformada nem chega ao servidor', async () => {
    const { getStorage } = await import('./storage')
    for (const evil of ['../../x.jpg', `prestadores/${ID}/../../a.jpg`, 'qualquer-coisa', '']) {
      expect(await getStorage().get(evil), evil).toBeNull()
    }
    expect(fake.requests).toHaveLength(0)
  })

  it('apagar com falha do Storage só avisa (não derruba o cadastro que está desfazendo)', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const { getStorage } = await import('./storage')
    fake.failWith(500)
    await expect(getStorage().remove([KEY])).resolves.toBeUndefined()
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })

  it('remover lista vazia não faz requisição', async () => {
    const { getStorage } = await import('./storage')
    await getStorage().remove([])
    expect(fake.requests).toHaveLength(0)
  })
})

/* ---------------- Escolha do driver ---------------- */

describe('escolha do driver', () => {
  afterEach(() => vi.resetModules())

  it('sem configuração usa o disco (npm run dev e Docker)', async () => {
    const { getStorage } = await import('./storage')
    expect(() => getStorage()).not.toThrow()
  })

  it('na Vercel o padrão é o Supabase: sem as chaves, falha cedo e dizendo o que falta', async () => {
    process.env.VERCEL = '1'
    const { getStorage } = await import('./storage')
    expect(() => getStorage()).toThrow(/SUPABASE_URL/)
  })

  it('STORAGE_DRIVER=supabase sem chave de servidor também falha dizendo o que falta', async () => {
    process.env.STORAGE_DRIVER = 'supabase'
    process.env.SUPABASE_URL = 'https://abc.supabase.co'
    const { getStorage } = await import('./storage')
    expect(() => getStorage()).toThrow(/SUPABASE_SERVICE_ROLE_KEY/)
  })

  it('removePhotos nunca lança, nem com o Storage mal configurado (roda dentro do tratamento de erro do cadastro)', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    process.env.STORAGE_DRIVER = 'supabase' // sem SUPABASE_URL: getStorage() lança
    const { removePhotos } = await import('./uploads')
    await expect(removePhotos([])).resolves.toBeUndefined() // lista vazia: nem tenta
    expect(warn).not.toHaveBeenCalled()
    await expect(removePhotos([KEY])).resolves.toBeUndefined()
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })

  it('STORAGE_DRIVER inválido é recusado', async () => {
    process.env.STORAGE_DRIVER = 's3'
    const { getStorage } = await import('./storage')
    expect(() => getStorage()).toThrow(/STORAGE_DRIVER/)
  })
})

/* ---------------- Disco ---------------- */

describe('driver local', () => {
  let dir: string
  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'chamaai-storage-'))
    process.env.UPLOAD_DIR = dir
  })
  afterEach(() => rm(dir, { recursive: true, force: true }))

  it('grava, lê, apaga e remove a pasta do prestador quando esvazia', async () => {
    const { getStorage } = await import('./storage')
    const { existsSync } = await import('node:fs')
    const s = getStorage()
    await s.put(KEY, BYTES, 'image/jpeg')
    expect((await s.get(KEY))?.data.equals(BYTES)).toBe(true)
    expect((await s.get(KEY))?.contentType).toBe('image/jpeg')
    await s.remove([KEY])
    expect(await s.get(KEY)).toBeNull()
    expect(existsSync(path.join(dir, 'prestadores', ID))).toBe(false)
  })

  it('não sobrescreve e recusa chave fora do formato (nada de sair da pasta)', async () => {
    const { getStorage } = await import('./storage')
    const s = getStorage()
    await s.put(KEY, BYTES, 'image/jpeg')
    await expect(s.put(KEY, BYTES, 'image/jpeg')).rejects.toThrow()
    await expect(s.put('../fora.jpg', BYTES, 'image/jpeg')).rejects.toThrow(/inválida/)
    expect(await s.get('../../etc/passwd')).toBeNull()
  })
})
