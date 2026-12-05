import type { Metadata } from 'next'
import { Dashboard } from '@/components/admin/dashboard'
import { EmptyState } from '@/components/ui/card'
import { adminTabSchema, pageParamSchema } from '@/lib/schemas'
import { getAdmin, isSecureConnection } from '@/server/auth'
import { purgeOldQuotes } from '@/server/mutations'
import { getAdminData } from '@/server/queries'
import { LoginForm } from '@/components/admin/login-form'

export const metadata: Metadata = { title: 'Admin', robots: { index: false, follow: false } }
export const dynamic = 'force-dynamic'

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> }

export default async function AdminPage({ searchParams }: Props) {
  // Sem sessão: mostra o login na própria URL /admin (e nenhum dado do painel é consultado).
  // Por http fora do localhost nem o formulário aparece: a senha seguiria em texto puro pela rede.
  if (!(await getAdmin())) {
    if (await isSecureConnection()) return <LoginForm />
    return (
      <EmptyState icon="🔒" title="Use uma conexão segura (HTTPS)" className="mx-auto mt-6 max-w-[520px]">
        Por segurança, o login do admin só é oferecido por HTTPS ou em localhost. Abra o site pelo endereço https://…
        (ou, se ele já é https e você vê isto, o proxy precisa enviar o cabeçalho X-Forwarded-Proto).
      </EmptyState>
    )
  }
  const params = await searchParams
  const tab = adminTabSchema.parse(params.aba)
  const pagina = pageParamSchema.parse(params.pagina)
  await purgeOldQuotes().catch((err) => console.warn('[quotes] não limpou pedidos antigos', err))
  return <Dashboard tab={tab} {...await getAdminData(tab, pagina)} />
}
