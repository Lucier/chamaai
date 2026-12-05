import type { NextConfig } from 'next'

const config: NextConfig = {
  // Gera .next/standalone: imagem Docker enxuta, sem node_modules completo. Na Vercel (que define VERCEL no build)
  // não se usa: ela monta as funções por conta própria.
  output: process.env.VERCEL ? undefined : 'standalone',
  // O rastreador de arquivos arrasta o código-fonte de src/server para a imagem; ele já está compilado em .next.
  outputFileTracingExcludes: { '/*': ['./src/**/*'] },
  poweredByHeader: false,
  // Entra no pacote do navegador no momento do build (não é segredo: só "true" ou "false"). O BotID só funciona dentro
  // da Vercel, e o cliente dele trava os envios fora dela; veja src/instrumentation-client.ts.
  env: { BOTID_ENABLED: process.env.VERCEL ? 'true' : 'false' },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          // Os navegadores só respeitam este cabeçalho em respostas HTTPS (e ignoram em IP), então é inofensivo em http/dev.
          { key: 'Strict-Transport-Security', value: 'max-age=31536000' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          // A câmera fica liberada só para o próprio site: o seletor de fotos do cadastro (<input type="file" accept="image/*">)
          // oferece "Câmera" no Android, e com camera=() o Chrome esconde essa opção. O site não usa getUserMedia.
          { key: 'Permissions-Policy', value: 'camera=(self), microphone=(), geolocation=()' },
        ],
      },
      {
        // O navegador precisa rever o service worker a cada visita, senão uma versão nova demora a chegar.
        source: '/sw.js',
        headers: [
          { key: 'Content-Type', value: 'application/javascript; charset=utf-8' },
          { key: 'Cache-Control', value: 'no-cache, no-store, must-revalidate' },
          { key: 'Service-Worker-Allowed', value: '/' },
        ],
      },
    ]
  },
  experimental: {
    serverActions: {
      // Vale para TODA Server Action (o Next não permite um limite por action), então fica pequeno: login, avaliação e
      // orçamento mandam dezenas de KB no máximo. O cadastro, que leva as fotos, NÃO é uma Server Action: é
      // POST /api/cadastro, com limite próprio (MAX_REGISTER_BODY_BYTES, src/lib/constants.ts).
      bodySizeLimit: '100kb',
    },
  },
}

export default config
