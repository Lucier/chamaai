import { NextResponse, type NextRequest } from 'next/server'
import { buildCsp } from '@/server/csp'

/**
 * Gera um nonce novo por requisição e envia a Content-Security-Policy (veja src/server/csp.ts).
 * O Next lê o nonce da própria política na requisição e o aplica a todos os scripts que ele injeta,
 * por isso as páginas precisam ser renderizadas por requisição (dinâmicas), nunca pré-geradas no build.
 */
export function proxy(request: NextRequest) {
  const nonce = Buffer.from(crypto.randomUUID()).toString('base64')
  const csp = buildCsp(nonce, process.env.NODE_ENV === 'development')

  const requestHeaders = new Headers(request.headers)
  requestHeaders.set('x-nonce', nonce)
  requestHeaders.set('Content-Security-Policy', csp)

  const response = NextResponse.next({ request: { headers: requestHeaders } })
  response.headers.set('Content-Security-Policy', csp)
  return response
}

export const config = {
  matcher: [
    {
      // Fora: arquivos estáticos e respostas que não são páginas (a rota /uploads e a API mandam a própria política).
      source: '/((?!api|_next/static|_next/image|favicon.ico|sw.js|offline.html|icons/|uploads/).*)',
      // Prefetch do next/link não executa scripts: não precisa de nonce.
      missing: [
        { type: 'header', key: 'next-router-prefetch' },
        { type: 'header', key: 'purpose', value: 'prefetch' },
      ],
    },
  ],
}
