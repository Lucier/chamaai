import 'server-only'
import sharp from 'sharp'
import { MAX_PHOTO_BYTES, MAX_PHOTOS } from '@/lib/constants'
import { EXT_MIME, getStorage, type Ext } from './storage'

// A chave (prestadores/<id>/<arquivo>) e o lugar onde a foto fica (disco ou Supabase) estão em storage.ts.
export { resolveUploadPath, uploadProviderId } from './storage'

export class UploadError extends Error {}

/** Identifica o formato pelos primeiros bytes (não confia no nome nem no Content-Type enviados). */
export function sniffImage(buf: Buffer): Ext | null {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg'
  if (buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return 'png'
  }
  if (
    buf.length > 12 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'webp'
  }
  return null
}

/** Teto de pixels de uma foto (~16 MP): um arquivo pequeno que "explode" na memória (bomba de descompressão) é recusado. */
export const MAX_PHOTO_PIXELS = 16_000_000

/**
 * Decodifica e REGRAVA a imagem (não só confere o começo do arquivo): o resultado é sempre uma imagem válida do
 * formato anunciado, sem EXIF/GPS/XMP nem bytes a mais (HTML ou código escondido num arquivo que também é imagem),
 * e com no máximo MAX_PHOTO_PIXELS. Devolve null se não for uma imagem íntegra. O navegador já reduz a foto antes
 * do envio, mas isto roda no servidor porque quem chama a action direto não passa pelo navegador.
 */
export async function sanitizeImage(buf: Buffer): Promise<{ data: Buffer; ext: Ext } | null> {
  const ext = sniffImage(buf)
  if (!ext) return null
  try {
    // rotate() aplica a orientação do EXIF (a foto não "deita") e o sharp não copia metadados para a saída.
    const img = sharp(buf, { limitInputPixels: MAX_PHOTO_PIXELS }).rotate()
    const data =
      ext === 'jpg'
        ? await img.jpeg({ quality: 90 }).toBuffer()
        : ext === 'png'
          ? await img.png({ compressionLevel: 9 }).toBuffer()
          : await img.webp({ quality: 90 }).toBuffer()
    return { data, ext }
  } catch {
    return null // corrompida, truncada, grande demais ou não é imagem de verdade
  }
}

/**
 * Confere quantidade e tamanho de TODAS as fotos antes de decodificar qualquer uma (decodificar é o passo caro).
 * Devolve a mensagem de erro para o usuário, ou null se estiver tudo dentro dos limites.
 */
export function checkPhotoFiles(files: readonly { size: number }[]): string | null {
  if (files.length > MAX_PHOTOS) return `Máximo de ${MAX_PHOTOS} fotos.`
  if (files.some((f) => f.size > MAX_PHOTO_BYTES)) {
    return `Cada foto pode ter no máximo ${MAX_PHOTO_BYTES / 1024 / 1024} MB.`
  }
  return null
}

/** URL pública de uma foto a partir da chave guardada no banco. */
export const photoUrl = (key: string) => `/uploads/${key}`

/** Grava as fotos e devolve as chaves (prestadores/<id>/<n>-<hora>.<ext>). Em caso de erro, apaga o que já gravou. */
export async function savePhotos(providerId: string, files: File[]): Promise<string[]> {
  const problem = checkPhotoFiles(files)
  if (problem) throw new UploadError(problem)
  const storage = getStorage()
  const keys: string[] = []
  try {
    for (const [i, file] of files.entries()) {
      const buf = Buffer.from(await file.arrayBuffer())
      const clean = await sanitizeImage(buf)
      if (!clean) throw new UploadError('Foto muito grande ou em formato não aceito.')
      const key = `prestadores/${providerId}/${i + 1}-${Date.now()}.${clean.ext}`
      await storage.put(key, clean.data, EXT_MIME[clean.ext])
      keys.push(key)
    }
    return keys
  } catch (err) {
    await removePhotos(keys)
    throw err
  }
}

/**
 * Apaga as fotos. Nunca lança: é chamada justamente quando algo já deu errado (cadastro desfeito, prestador apagado), e
 * uma falha aqui não pode esconder a resposta que o usuário precisa ver. Lista vazia nem toca no Storage.
 */
export async function removePhotos(keys: string[]): Promise<void> {
  if (!keys.length) return
  try {
    await getStorage().remove(keys)
  } catch (e) {
    console.warn('[uploads] não removeu', keys, e)
  }
}

export async function readUpload(key: string): Promise<{ data: Buffer; contentType: string } | null> {
  return getStorage().get(key)
}
