import { existsSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import sharp from 'sharp'
import { beforeAll, describe, expect, it } from 'vitest'
import { MAX_PHOTO_BYTES } from '@/lib/constants'

beforeAll(() => {
  process.env.DATABASE_URL = 'postgres://x:x@localhost:5432/x'
  process.env.UPLOAD_DIR = path.join('/tmp', 'chamaai-test-uploads')
})

const solid = (w: number, h: number) => ({ create: { width: w, height: h, channels: 3 as const, background: '#d33' } })

describe('sanitizeImage: reencoda a foto no servidor', () => {
  it('apaga EXIF/GPS: nada do que estava nos metadados sobrevive', async () => {
    const { sanitizeImage } = await import('./uploads')
    const withExif = await sharp(solid(64, 48))
      .jpeg()
      .withExif({ IFD0: { Copyright: 'SEGREDO-GPS-123', ImageDescription: 'casa da fulana' } })
      .toBuffer()
    expect(withExif.includes(Buffer.from('SEGREDO-GPS-123'))).toBe(true) // o arquivo de entrada tem mesmo

    const out = await sanitizeImage(withExif)
    expect(out?.ext).toBe('jpg')
    expect(out!.data.includes(Buffer.from('SEGREDO-GPS-123'))).toBe(false)
    expect(out!.data.includes(Buffer.from('casa da fulana'))).toBe(false)
    expect((await sharp(out!.data).metadata()).exif).toBeUndefined()
  })

  it('neutraliza arquivo poliglota: bytes colados depois da imagem (HTML/JS) são descartados', async () => {
    const { sanitizeImage } = await import('./uploads')
    const jpeg = await sharp(solid(32, 32)).jpeg().toBuffer()
    const evil = Buffer.concat([jpeg, Buffer.from('<script>alert(document.cookie)</script>')])
    const out = await sanitizeImage(evil)
    expect(out).not.toBeNull()
    expect(out!.data.includes(Buffer.from('<script>'))).toBe(false)
  })

  it('recusa quem só se parece com imagem (começa com os bytes certos, mas não é uma)', async () => {
    const { sanitizeImage } = await import('./uploads')
    const fake = Buffer.concat([
      Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
      Buffer.from('<html><script>alert(1)</script></html>'),
    ])
    expect(await sanitizeImage(fake)).toBeNull()
    expect(await sanitizeImage(Buffer.from('GIF89a....'))).toBeNull()
    expect(await sanitizeImage(Buffer.alloc(0))).toBeNull()
  })

  it('recusa imagem truncada/corrompida', async () => {
    const { sanitizeImage } = await import('./uploads')
    const png = await sharp(solid(200, 200)).png().toBuffer()
    expect(await sanitizeImage(png.subarray(0, Math.floor(png.length / 2)))).toBeNull()
  })

  it('recusa "bomba de descompressão": arquivo pequeno com pixels demais', async () => {
    const { sanitizeImage, MAX_PHOTO_PIXELS } = await import('./uploads')
    const side = Math.ceil(Math.sqrt(MAX_PHOTO_PIXELS)) + 100
    const bomb = await sharp(solid(side, side)).png({ compressionLevel: 9 }).toBuffer()
    expect(bomb.length).toBeLessThan(MAX_PHOTO_BYTES) // cabe no limite de upload...
    expect(await sanitizeImage(bomb)).toBeNull() // ...mas explodiria na memória
  })

  it('aplica a orientação do EXIF antes de apagá-lo: a foto não "deita"', async () => {
    const { sanitizeImage } = await import('./uploads')
    const landscape = await sharp(solid(60, 30)).jpeg().withMetadata({ orientation: 6 }).toBuffer() // 6 = girar 90°
    const out = await sanitizeImage(landscape)
    const meta = await sharp(out!.data).metadata()
    expect([meta.width, meta.height]).toEqual([30, 60])
    expect(meta.orientation).toBeUndefined()
  })

  it('mantém o formato e a transparência do PNG, e aceita WebP', async () => {
    const { sanitizeImage } = await import('./uploads')
    const png = await sharp({
      create: { width: 20, height: 20, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0.5 } },
    })
      .png()
      .toBuffer()
    const outPng = await sanitizeImage(png)
    expect(outPng?.ext).toBe('png')
    expect((await sharp(outPng!.data).metadata()).hasAlpha).toBe(true)

    const outWebp = await sanitizeImage(await sharp(solid(20, 20)).webp().toBuffer())
    expect(outWebp?.ext).toBe('webp')
  })
})

describe('uploadProviderId', () => {
  const id = '3f1c2b4e-6a7d-4e8f-9a0b-1c2d3e4f5a6b'
  it('extrai o prestador de uma chave válida', async () => {
    const { uploadProviderId } = await import('./uploads')
    expect(uploadProviderId(`prestadores/${id}/1-1700000000000.jpg`)).toBe(id)
  })
  it('recusa chave malformada, traversal, extensão estranha e "uuid" que não é uuid', async () => {
    const { uploadProviderId } = await import('./uploads')
    for (const bad of [
      `prestadores/${id}/../x.jpg`,
      `prestadores/${id}/a.svg`,
      `prestadores/${id}/a.jpg/extra`,
      `prestadores/${'-'.repeat(36)}/a.jpg`,
      `outra/${id}/a.jpg`,
      `/etc/passwd`,
      '',
    ]) {
      expect(uploadProviderId(bad)).toBeNull()
    }
  })
})

describe('limites de quantidade e tamanho das fotos', () => {
  const MB = 1024 * 1024
  const fake = (bytes: number) => ({ size: bytes })

  it('checkPhotoFiles aceita até 4 fotos no tamanho máximo (exatamente no teto)', async () => {
    const { checkPhotoFiles } = await import('./uploads')
    expect(checkPhotoFiles([])).toBeNull()
    expect(
      checkPhotoFiles([fake(MAX_PHOTO_BYTES), fake(MAX_PHOTO_BYTES), fake(MAX_PHOTO_BYTES), fake(MAX_PHOTO_BYTES)]),
    ).toBeNull()
  })

  it('checkPhotoFiles recusa a quinta foto e qualquer foto acima do tamanho máximo, em qualquer posição', async () => {
    const { checkPhotoFiles } = await import('./uploads')
    expect(checkPhotoFiles(Array.from({ length: 5 }, () => fake(1)))).toMatch(/Máximo de 4 fotos/)
    expect(checkPhotoFiles([fake(MAX_PHOTO_BYTES + 1)])).toMatch(new RegExp(`no máximo ${MAX_PHOTO_BYTES / MB} MB`))
    expect(checkPhotoFiles([fake(10), fake(10), fake(MAX_PHOTO_BYTES + 1)])).toMatch(
      new RegExp(`no máximo ${MAX_PHOTO_BYTES / MB} MB`),
    )
  })

  it('savePhotos recusa o lote inteiro e não grava nada se uma das fotos passa do limite', async () => {
    const { savePhotos, UploadError } = await import('./uploads')
    const ok = new File([new Uint8Array(await sharp(solid(32, 32)).jpeg().toBuffer())], 'ok.jpg')
    const gigante = new File([new Uint8Array(MAX_PHOTO_BYTES + 1)], 'gigante.jpg')
    const id = randomUUID()
    const err = await savePhotos(id, [ok, gigante]).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(UploadError)
    expect((err as Error).message).toMatch(new RegExp(`no máximo ${MAX_PHOTO_BYTES / MB} MB`))
    expect(existsSync(path.join(process.env.UPLOAD_DIR!, 'prestadores', id))).toBe(false)
  })

  it('savePhotos recusa mais de 4 fotos', async () => {
    const { savePhotos, UploadError } = await import('./uploads')
    const f = new File([new Uint8Array(10)], 'x.jpg')
    await expect(savePhotos(randomUUID(), [f, f, f, f, f])).rejects.toBeInstanceOf(UploadError)
  })
})
