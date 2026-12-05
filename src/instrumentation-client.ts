import { initBotId } from 'botid/client/core'

/*
 * Vercel BotID: o navegador anexa um desafio invisível (sem CAPTCHA) aos envios abaixo, e o servidor confere o veredito
 * com `isBot()` (src/server/bot.ts). Cada entrada precisa casar com o caminho e o método da REQUISIÇÃO, e uma Server
 * Action é um POST para a URL da página em que o formulário está:
 *
 *   /api/cadastro   cadastro de prestador (fetch)
 *   /prestador/*    avaliação e pedido de orçamento (Server Actions; também valem quando o perfil abre como modal,
 *                   porque a URL do navegador vira /prestador/<id>)
 *   /admin          login do admin (Server Action)
 *
 * Se criar outro envio público, liste-o aqui E chame `isBot()` no servidor: sem a entrada, o BotID acusa "robô" para
 * gente de verdade; sem a chamada, ele não protege nada.
 *
 * SÓ NA VERCEL. O script do desafio (`/149e…/c.js`) é servido pela plataforma. Fora dela (Docker, `next start`) ele não
 * existe, e o `fetch` instrumentado fica pendurado esperando por ele: cadastro, login, avaliação e orçamento travariam
 * em "Enviando…". `BOTID_ENABLED` é fixado no BUILD pelo next.config.ts (a Vercel define VERCEL durante o build).
 */
if (process.env.BOTID_ENABLED === 'true') {
  initBotId({
    protect: [
      { path: '/api/cadastro', method: 'POST' },
      { path: '/prestador/*', method: 'POST' },
      { path: '/admin', method: 'POST' },
    ],
  })
}
