'use client'

import { useRouter } from 'next/navigation'
import { useState, useTransition, type FormEvent } from 'react'
import { changePassword, logoutAllDevices } from '@/actions/admin'
import { Button } from '@/components/ui/button'
import { InnerBox } from '@/components/ui/card'
import { Required, TextField } from '@/components/ui/fields'
import { useToast } from '@/components/ui/providers'
import { changePasswordSchema, firstErrors } from '@/lib/schemas'

const EMPTY = { current: '', next: '', confirm: '' }

/** "Segurança da conta": trocar a senha e sair de todos os aparelhos. */
export function AccountPanel() {
  const router = useRouter()
  const toast = useToast()
  const [form, setForm] = useState(EMPTY)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [pending, startTransition] = useTransition()

  const set = (key: keyof typeof EMPTY) => (value: string) => {
    setForm((f) => ({ ...f, [key]: value }))
    setErrors((e) => ({ ...e, [key]: '' }))
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault()
    const parsed = changePasswordSchema.safeParse(form)
    if (!parsed.success) return setErrors(firstErrors(parsed.error))
    startTransition(async () => {
      const res = await changePassword(form).catch(() => null)
      if (!res) return setErrors({ confirm: 'Sem conexão com o servidor. Tente de novo.' })
      if (!res.ok) return setErrors(res.fieldErrors ?? { confirm: res.message })
      setForm(EMPTY)
      setErrors({})
      toast('Senha trocada. Os outros aparelhos foram desconectados.', 'success')
      router.refresh()
    })
  }

  function onLogoutAll() {
    startTransition(async () => {
      await logoutAllDevices()
      toast('Você saiu de todos os aparelhos.')
    })
  }

  return (
    <details className="group print:hidden">
      <summary className="inline-flex cursor-pointer list-none items-center gap-2 rounded-lg px-3 py-1.5 text-[13px] font-semibold text-primary hover:bg-primary-soft">
        Segurança da conta
        <span aria-hidden className="transition group-open:rotate-90">
          ›
        </span>
      </summary>
      <InnerBox className="mt-2 max-w-[560px]">
        <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
          <h2>Trocar a senha</h2>
          <TextField
            id="cpCurrent"
            type="password"
            maxLength={72}
            autoComplete="current-password"
            label={
              <>
                Senha atual <Required />
              </>
            }
            value={form.current}
            error={errors.current}
            onChange={(e) => set('current')(e.target.value)}
          />
          <TextField
            id="cpNext"
            type="password"
            maxLength={72}
            autoComplete="new-password"
            label={
              <>
                Nova senha <Required />
              </>
            }
            hint="Mínimo de 10 caracteres, com letras e números, sem conter o seu e-mail."
            value={form.next}
            error={errors.next}
            onChange={(e) => set('next')(e.target.value)}
          />
          <TextField
            id="cpConfirm"
            type="password"
            maxLength={72}
            autoComplete="new-password"
            label={
              <>
                Repita a nova senha <Required />
              </>
            }
            value={form.confirm}
            error={errors.confirm}
            onChange={(e) => set('confirm')(e.target.value)}
          />
          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" disabled={pending}>
              {pending ? 'Salvando…' : 'Trocar senha'}
            </Button>
            <span className="text-[13px] text-muted">Os outros aparelhos são desconectados; este continua logado.</span>
          </div>
        </form>
        <hr className="my-5 border-line" />
        <h2>Sair de todos os aparelhos</h2>
        <p className="mt-1 mb-3 text-[13px] text-muted">
          Encerra o painel em todos os navegadores (inclusive este) e esquece os aparelhos conhecidos. Use se perdeu um
          aparelho ou suspeita que alguém entrou.
        </p>
        <Button variant="ghostDanger" size="sm" disabled={pending} onClick={onLogoutAll}>
          Sair de todos os aparelhos
        </Button>
      </InnerBox>
    </details>
  )
}
