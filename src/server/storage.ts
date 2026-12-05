import 'server-only'
import { mkdir, readFile, rm, rmdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { createClient } from '@supabase/supabase-js'
import { z } from 'zod'
import { getEnv } from './env'

/*
 * Onde as fotos ficam guardadas. Duas opções, escolhidas por STORAGE_DRIVER:
 *   - local     pasta em disco (UPLOAD_DIR): `npm run dev` e Docker (volume).
 *   - supabase  bucket PRIVADO do Supabase Storage: obrigatório na Vercel, onde o disco é só de leitura e some entre
 *               execuções.
 * Nos dois casos a foto só sai daqui por /uploads/<chave>, que confere se o prestador está aprovado (o bucket nunca é público).
 */

export const EXT_MIME = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' } as const
export type Ext = keyof typeof EXT_MIME

export type PhotoStorage = {
  /** Grava a foto; falha se a chave já existir. */
  put(key: string, data: Buffer, contentType: string): Promise<void>
  /** Lê a foto, ou null se não existir. */
  get(key: string): Promise<{ data: Buffer; contentType: string } | null>
  /** Apaga as fotos (chave inexistente não é erro). */
  remove(keys: string[]): Promise<void>
}

const KEY_RE =
  /^prestadores\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/[A-Za-z0-9._-]+\.(jpg|png|webp)$/

/** Id do prestador dono da foto (a chave tem o formato prestadores/<uuid>/<arquivo>), ou null se a chave for inválida. */
export function uploadProviderId(key: string): string | null {
  return KEY_RE.exec(key)?.[1] ?? null
}

const mimeOf = (key: string) => EXT_MIME[key.slice(key.lastIndexOf('.') + 1) as Ext]

/* ---------------- Disco ---------------- */

/** Converte uma chave em caminho de arquivo, ou null se for inválida / tentar sair da pasta. */
export function resolveUploadPath(key: string): string | null {
  if (!KEY_RE.test(key) || key.includes('..')) return null
  const root = getEnv().UPLOAD_DIR
  const full = path.resolve(root, key)
  return full.startsWith(root + path.sep) ? full : null
}

function localStorage(): PhotoStorage {
  return {
    async put(key, data) {
      const target = resolveUploadPath(key)
      if (!target) throw new Error(`Chave de foto inválida: ${key}`)
      await mkdir(/*turbopackIgnore: true*/ path.dirname(target), { recursive: true })
      await writeFile(/*turbopackIgnore: true*/ target, data, { flag: 'wx' })
    },
    async get(key) {
      const file = resolveUploadPath(key)
      if (!file) return null
      try {
        return { data: await readFile(/*turbopackIgnore: true*/ file), contentType: mimeOf(key)! }
      } catch {
        return null
      }
    },
    async remove(keys) {
      const root = getEnv().UPLOAD_DIR
      const dirs = new Set<string>()
      for (const key of keys) {
        const file = resolveUploadPath(key)
        if (!file) continue
        await rm(/*turbopackIgnore: true*/ file, { force: true }).catch((e) =>
          console.warn('[uploads] não removeu', key, e),
        )
        dirs.add(path.dirname(file))
      }
      for (const dir of dirs) {
        // rmdir só remove pasta vazia (e falha em silêncio se ainda houver algo dentro)
        if (dir !== root) await rmdir(/*turbopackIgnore: true*/ dir).catch(() => undefined)
      }
    },
  }
}

/* ---------------- Supabase Storage ---------------- */

const supabaseEnvSchema = z.object({
  SUPABASE_URL: z.url({
    error: 'SUPABASE_URL é obrigatório com STORAGE_DRIVER=supabase (https://<projeto>.supabase.co)',
  }),
  /** Chave de servidor (a "secret key" nova, sb_secret_…, ou a service_role antiga). Passa por cima das regras do bucket: nunca no navegador. */
  SUPABASE_SERVICE_ROLE_KEY: z
    .string({ error: 'SUPABASE_SERVICE_ROLE_KEY é obrigatório com STORAGE_DRIVER=supabase' })
    .min(20, 'SUPABASE_SERVICE_ROLE_KEY parece inválida'),
  SUPABASE_STORAGE_BUCKET: z.string().min(3).default('prestadores'),
})

export type SupabaseLike = {
  storage: {
    from(bucket: string): {
      upload(
        key: string,
        body: Buffer,
        opts: { contentType: string; upsert: boolean },
      ): PromiseLike<{ error: StorageErr | null }>
      download(key: string): PromiseLike<{ data: Blob | null; error: StorageErr | null }>
      remove(keys: string[]): PromiseLike<{ error: StorageErr | null }>
    }
  }
}
type StorageErr = { message: string; status?: number; statusCode?: string | number }

const isNotFound = (e: StorageErr) => Number(e.statusCode) === 404 || e.status === 404 || /not.?found/i.test(e.message)

/** Exportado para os testes poderem trocar o cliente por um simulado. */
export function supabaseStorage(client: SupabaseLike, bucket: string): PhotoStorage {
  const files = () => client.storage.from(bucket)
  return {
    async put(key, data, contentType) {
      const { error } = await files().upload(key, data, { contentType, upsert: false })
      if (error) throw new Error(`Supabase Storage: ${error.message}`)
    },
    async get(key) {
      if (!KEY_RE.test(key)) return null
      const { data, error } = await files().download(key)
      if (error) {
        if (isNotFound(error)) return null
        throw new Error(`Supabase Storage: ${error.message}`)
      }
      return data ? { data: Buffer.from(await data.arrayBuffer()), contentType: mimeOf(key)! } : null
    },
    async remove(keys) {
      if (!keys.length) return
      const { error } = await files().remove(keys)
      if (error) console.warn('[uploads] não removeu', keys, error.message)
    },
  }
}

/* ---------------- Escolha do driver ---------------- */

const driverSchema = z.enum(['local', 'supabase'])

/**
 * Na Vercel o padrão é `supabase` (o disco de lá não serve para guardar nada); fora dela, `local`. Fica fora de
 * getEnv() de propósito: migrações e seed usam o banco, não as fotos, e não devem exigir estas variáveis.
 */
function chooseDriver(): z.infer<typeof driverSchema> {
  const parsed = driverSchema.safeParse(
    process.env.STORAGE_DRIVER?.trim() || (process.env.VERCEL ? 'supabase' : 'local'),
  )
  if (!parsed.success) throw new Error('STORAGE_DRIVER inválido: use "local" ou "supabase".')
  return parsed.data
}

let cached: PhotoStorage | undefined

export function getStorage(): PhotoStorage {
  if (cached) return cached
  let storage: PhotoStorage
  if (chooseDriver() === 'supabase') {
    const parsed = supabaseEnvSchema.safeParse(process.env)
    if (!parsed.success) {
      const detail = parsed.error.issues.map((i) => i.message).join('; ')
      throw new Error(`Variáveis de ambiente inválidas — ${detail}`)
    }
    const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_STORAGE_BUCKET } = parsed.data
    const client = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    })
    storage = supabaseStorage(client as unknown as SupabaseLike, SUPABASE_STORAGE_BUCKET)
  } else {
    storage = localStorage()
  }
  cached = storage
  return storage
}
