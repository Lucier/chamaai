import { getAdmin } from '@/server/auth'
import { getProviderStatus } from '@/server/queries'
import { readUpload, uploadProviderId } from '@/server/uploads'

export const dynamic = 'force-dynamic'

const NOT_FOUND = () => new Response('Não encontrado', { status: 404 })

/**
 * Serve as fotos guardadas pelo app (pasta UPLOAD_DIR ou bucket privado do Supabase; o `public/` do Next não enxerga
 * arquivos criados depois do build). Só as de prestadores APROVADOS são públicas: a foto de um cadastro pendente,
 * recusado ou pausado só abre para o admin.
 */
export async function GET(_req: Request, ctx: { params: Promise<{ path: string[] }> }) {
  const { path } = await ctx.params
  const key = path.join('/')
  const providerId = uploadProviderId(key)
  if (!providerId) return NOT_FOUND()

  const approved = (await getProviderStatus(providerId)) === 'approved'
  if (!approved && !(await getAdmin())) return NOT_FOUND()

  const file = await readUpload(key)
  if (!file) return NOT_FOUND()
  return new Response(new Uint8Array(file.data), {
    headers: {
      'Content-Type': file.contentType,
      // O nome do arquivo tem timestamp (o conteúdo nunca muda), mas a VISIBILIDADE muda: se o prestador for recusado ou
      // apagado, a foto não pode ficar um ano nos caches. Por isso só 1 h e nada de `immutable`. `s-maxage` é o que
      // faz o cache da Vercel guardar a resposta (sem ele, cada foto de cada visita chamaria a função e o Storage).
      'Cache-Control': approved ? 'public, max-age=3600, s-maxage=3600' : 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      // Se alguém abrir a URL da foto direto, o navegador não executa nada dela.
      'Content-Security-Policy': "default-src 'none'; sandbox",
    },
  })
}
