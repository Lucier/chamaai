import { randomUUID } from 'node:crypto'
import { revalidatePath } from 'next/cache'
import { MAX_REGISTER_BODY_BYTES } from '@/lib/constants'
import { parseProvider } from '@/lib/schemas'
import type { ActionResult } from '@/lib/types'
import { BOT_BLOCKED, isBot } from '@/server/bot'
import { insertProvider } from '@/server/mutations'
import { clientIp, rateLimit, TOO_MANY } from '@/server/rate-limit'
import { BodyTooLargeError, isSameOrigin, readFormDataLimited } from '@/server/request'
import { checkPhotoFiles, removePhotos, savePhotos, UploadError } from '@/server/uploads'

export const dynamic = 'force-dynamic'
// Na Vercel: processar 4 fotos (sharp) e enviá-las ao Storage cabe folgado em 30 s; o padrão da plataforma pode ser menor.
export const maxDuration = 30

/**
 * Cadastro público de prestador (entra como "pendente" até o admin aprovar).
 *
 * É uma rota e não uma Server Action de propósito: o Next só aceita UM limite de corpo para todas as actions, e o
 * cadastro é o único envio grande (fotos). Aqui o limite é só dele (MAX_REGISTER_BODY_BYTES), enquanto as actions
 * (login, avaliação, orçamento) ficam com um teto de dezenas de KB — veja `bodySizeLimit` em next.config.ts.
 * A resposta tem o mesmo formato das actions (ActionResult) e o status HTTP diz o tipo de falha.
 */
export async function POST(request: Request) {
  const reply = (status: number, body: ActionResult) =>
    Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } })
  const h = request.headers

  // O Next confere a origem das Server Actions sozinho; numa rota comum isso é por nossa conta.
  if (!isSameOrigin(h.get('origin'), h.get('host'), h.get('x-forwarded-host'))) {
    return reply(403, { ok: false, message: 'Origem não permitida.' })
  }
  // Robô (Vercel BotID): recusado antes de qualquer trabalho, inclusive o acesso ao banco do limitador.
  if (await isBot()) return reply(403, { ok: false, message: BOT_BLOCKED })
  // Antes de ler o corpo: quem estourou o limite de tentativas não faz o servidor receber nem um byte.
  try {
    if (!(await rateLimit(`register:${await clientIp()}`, 5, 60 * 60_000)))
      return reply(429, { ok: false, message: TOO_MANY })
  } catch (err) {
    console.error('[cadastro] limitador', err)
    return reply(500, { ok: false, message: 'Não foi possível enviar seu cadastro. Tente de novo em instantes.' })
  }

  if (!h.get('content-type')?.toLowerCase().startsWith('multipart/form-data')) {
    return reply(415, { ok: false, message: 'Formato de envio não aceito.' })
  }
  let formData: FormData
  try {
    formData = await readFormDataLimited(request, MAX_REGISTER_BODY_BYTES)
  } catch (err) {
    if (err instanceof BodyTooLargeError) {
      return reply(413, {
        ok: false,
        message: 'Os dados enviados são grandes demais. Troque ou remova fotos e tente de novo.',
      })
    }
    return reply(400, { ok: false, message: 'Envio inválido. Recarregue a página e tente de novo.' })
  }

  const text = (key: string) => String(formData.get(key) ?? '')
  const parsed = parseProvider({
    name: text('name'),
    whatsapp: text('whatsapp'),
    category: text('category'),
    city: text('city'),
    price: text('price'),
    description: text('description'),
    terms: text('terms') === 'true',
  })
  if (!parsed.success) {
    return reply(422, { ok: false, message: 'Confira os campos marcados em vermelho.', fieldErrors: parsed.errors })
  }

  const files = formData.getAll('photos').filter((f): f is File => f instanceof File && f.size > 0)
  const photoProblem = checkPhotoFiles(files)
  if (photoProblem) return reply(422, { ok: false, message: photoProblem })

  const id = randomUUID()
  let keys: string[] = []
  try {
    keys = await savePhotos(id, files)
    await insertProvider(id, parsed.data, keys)
  } catch (err) {
    await removePhotos(keys)
    if (err instanceof UploadError) return reply(422, { ok: false, message: err.message })
    console.error('[cadastro]', err)
    return reply(500, { ok: false, message: 'Não foi possível enviar seu cadastro. Tente de novo em instantes.' })
  }

  revalidatePath('/', 'layout')
  return reply(200, { ok: true })
}
