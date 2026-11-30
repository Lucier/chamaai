/**
 * Content-Security-Policy da aplicação. O `nonce` muda a cada requisição: só entra no navegador o script que o
 * Next marcou com ele (e os que esse script carregar, `strict-dynamic`). Um script injetado por XSS não tem o nonce
 * e é bloqueado, mesmo que alguém consiga colocar HTML na página.
 *
 * - script-src sem 'unsafe-inline'. Em desenvolvimento o React exige 'unsafe-eval' (reconstrói pilhas de erro).
 * - style-src com 'unsafe-inline' porque o app usa `style={{…}}` (barras de nota, cor do avatar) e um nonce não cobre
 *   atributo `style`. Injeção de CSS é um risco bem menor que a de script.
 * - Sem `upgrade-insecure-requests`: quebraria o http://localhost de desenvolvimento.
 * - O envio ao WhatsApp é um link/`window.open` (navegação), que a CSP não restringe.
 */
export function buildCsp(nonce: string, isDev = false): string {
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${isDev ? " 'unsafe-eval'" : ''}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' blob: data:", // blob: = pré-visualização das fotos escolhidas no cadastro
    "font-src 'self'", // next/font serve a Inter do próprio domínio
    "connect-src 'self'",
    "worker-src 'self'", // /sw.js
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ')
}
