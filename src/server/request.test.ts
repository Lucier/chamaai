import { describe, expect, it } from 'vitest'
import { BodyTooLargeError, isSameOrigin, readFormDataLimited } from './request'

describe('isSameOrigin (CSRF do cadastro)', () => {
  it('aceita Origin igual ao Host (com e sem porta, sem diferenciar maiúsculas)', () => {
    expect(isSameOrigin('http://localhost:3000', 'localhost:3000', null)).toBe(true)
    expect(isSameOrigin('https://Chama.Ai', 'chama.ai', null)).toBe(true)
  })
  it('atrás de proxy vale o X-Forwarded-Host (primeiro da lista)', () => {
    expect(isSameOrigin('https://chama.ai', 'app:3000', 'chama.ai')).toBe(true)
    expect(isSameOrigin('https://chama.ai', 'app:3000', 'chama.ai, interno')).toBe(true)
  })
  it('recusa outro site, outra porta, "null" e origem malformada', () => {
    expect(isSameOrigin('https://evil.com', 'chama.ai', null)).toBe(false)
    expect(isSameOrigin('https://chama.ai.evil.com', 'chama.ai', null)).toBe(false)
    expect(isSameOrigin('http://localhost:4000', 'localhost:3000', null)).toBe(false)
    expect(isSameOrigin('null', 'chama.ai', null)).toBe(false)
    expect(isSameOrigin('lixo', 'chama.ai', null)).toBe(false)
  })
  it('sem Origin passa (não é navegador de vítima); com Origin mas sem Host recusa', () => {
    expect(isSameOrigin(null, 'chama.ai', null)).toBe(true)
    expect(isSameOrigin('https://chama.ai', null, null)).toBe(false)
  })
})

describe('readFormDataLimited: corpo multipart com teto', () => {
  const LIMIT = 1000
  const boundary = '----teste'
  const multipart = (payload: string) =>
    `--${boundary}\r\nContent-Disposition: form-data; name="a"\r\n\r\n${payload}\r\n--${boundary}--\r\n`
  const headers = { 'content-type': `multipart/form-data; boundary=${boundary}` }
  const req = (body: BodyInit, extra: Record<string, string> = {}) =>
    new Request('http://x/api', { method: 'POST', body, headers: { ...headers, ...extra } })
  /** Corpo em pedaços, SEM Content-Length (como um envio chunked), para provar que a contagem é de bytes reais. */
  const chunked = (text: string, chunkSize = 100) => {
    const bytes = new TextEncoder().encode(text)
    let i = 0
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (i >= bytes.length) return controller.close()
        controller.enqueue(bytes.slice(i, i + chunkSize))
        i += chunkSize
      },
    })
    return new Request('http://x/api', { method: 'POST', body: stream, headers, duplex: 'half' } as RequestInit)
  }

  it('lê o formulário quando cabe no limite', async () => {
    const fd = await readFormDataLimited(req(multipart('ola')), LIMIT)
    expect(fd.get('a')).toBe('ola')
    expect((await readFormDataLimited(chunked(multipart('ola')), LIMIT)).get('a')).toBe('ola')
  })

  it('recusa pelo Content-Length declarado, sem ler o corpo', async () => {
    const body = multipart('x'.repeat(5000))
    // Um cliente real declara o tamanho; um Request criado em memória não o calcula sozinho.
    const r = req(body, { 'content-length': String(new TextEncoder().encode(body).length) })
    await expect(readFormDataLimited(r, LIMIT)).rejects.toBeInstanceOf(BodyTooLargeError)
    expect(r.bodyUsed).toBe(false) // nem começou a consumir
  })

  it('recusa corpo chunked grande (sem Content-Length) contando os bytes que chegam', async () => {
    const r = chunked(multipart('x'.repeat(5000)))
    expect(r.headers.get('content-length')).toBeNull()
    await expect(readFormDataLimited(r, LIMIT)).rejects.toBeInstanceOf(BodyTooLargeError)
  })

  it('recusa quando o Content-Length mente (diz pouco, manda muito)', async () => {
    const big = multipart('x'.repeat(5000))
    const r = new Request('http://x/api', {
      method: 'POST',
      body: new ReadableStream<Uint8Array>({
        start(c) {
          c.enqueue(new TextEncoder().encode(big))
          c.close()
        },
      }),
      headers: { ...headers, 'content-length': '10' },
      duplex: 'half',
    } as RequestInit)
    await expect(readFormDataLimited(r, LIMIT)).rejects.toBeInstanceOf(BodyTooLargeError)
  })

  it('para de ler a origem ao estourar o limite (não puxa o corpo inteiro)', async () => {
    let pulled = 0
    const stream = new ReadableStream<Uint8Array>({
      async pull(controller) {
        // Cede ao event loop a cada pedaço: se o limite regredir, o teste estoura o timeout em vez de travar a suíte.
        await new Promise((resolve) => setTimeout(resolve, 0))
        pulled += 100
        controller.enqueue(new Uint8Array(100)) // nunca fecha: um envio "infinito"
      },
    })
    const r = new Request('http://x/api', { method: 'POST', body: stream, headers, duplex: 'half' } as RequestInit)
    await expect(readFormDataLimited(r, LIMIT)).rejects.toBeInstanceOf(BodyTooLargeError)
    expect(pulled).toBeLessThan(LIMIT * 20) // parou perto do limite, em vez de ler para sempre
  })

  it('corpo ausente ou que não é multipart vira TypeError (envio inválido), não "grande demais"', async () => {
    await expect(readFormDataLimited(new Request('http://x/api', { method: 'POST' }), LIMIT)).rejects.toBeInstanceOf(
      TypeError,
    )
    const lixo = new Request('http://x/api', { method: 'POST', body: 'lixo', headers })
    const err = await readFormDataLimited(lixo, LIMIT).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(TypeError)
    expect(err).not.toBeInstanceOf(BodyTooLargeError)
  })
})
