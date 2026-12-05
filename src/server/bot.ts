import 'server-only'
import { checkBotId } from 'botid/server'

export const BOT_BLOCKED = 'Não foi possível confirmar que você é uma pessoa. Recarregue a página e tente de novo.'

/**
 * true = a requisição veio de um robô e deve ser recusada (Vercel BotID, nível básico, sem custo).
 *
 * O BotID só funciona dentro da Vercel: ele precisa do token OIDC da plataforma e falha em `next start` e no Docker.
 * Por isso fora dela (VERCEL ausente) esta função devolve false e os outros freios continuam valendo (limite por IP,
 * checagem de origem, limites de tamanho e aprovação manual do cadastro). Em `next dev` o BotID também já responde
 * "humano".
 *
 * Se o serviço de verificação falhar, a requisição passa (e o erro vai para o log): um problema do BotID não pode
 * derrubar o cadastro nem o login, e quem tentar abusar ainda esbarra nos limites acima.
 */
export async function isBot(): Promise<boolean> {
  if (!process.env.VERCEL) return false
  try {
    return (await checkBotId()).isBot
  } catch (err) {
    console.error('[botid] não conseguiu verificar a requisição:', err)
    return false
  }
}
