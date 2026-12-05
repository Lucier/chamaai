'use client'

import { useState, useTransition } from 'react'
import { loadMoreReviews } from '@/actions/engagement'
import { Stars } from '@/components/ui/badges'
import { Button } from '@/components/ui/button'
import { useToast } from '@/components/ui/providers'
import { formatDate, pluralize } from '@/lib/format'
import type { Review } from '@/lib/types'

/**
 * Lista de avaliações do perfil: a primeira página vem pronta do servidor e "Ver mais avaliações" busca as seguintes.
 * (Sem número de página na URL de propósito: o perfil abre como modal por cima da busca, e a URL dele não deve mudar.)
 * Quem renderiza usa `key` com o total, para a lista recomeçar quando chega uma avaliação nova ou uma é apagada.
 */
export function ReviewList({ providerId, initial, total }: { providerId: string; initial: Review[]; total: number }) {
  const toast = useToast()
  const [items, setItems] = useState(initial)
  const [page, setPage] = useState(1)
  const [hasMore, setHasMore] = useState(initial.length < total)
  const [pending, startTransition] = useTransition()

  function more() {
    startTransition(async () => {
      const res = await loadMoreReviews(providerId, page + 1).catch(() => null)
      if (!res) return toast('Sem conexão com o servidor. Confira a internet e tente de novo.', 'error')
      if (!res.ok) return toast(res.message, 'error')
      // Se uma avaliação nova foi aprovada no meio do caminho, a página seguinte pode repetir uma já mostrada.
      setItems((prev) => {
        const seen = new Set(prev.map((r) => r.id))
        return [...prev, ...res.data.reviews.filter((r) => !seen.has(r.id))]
      })
      setPage(page + 1)
      setHasMore(res.data.hasMore)
    })
  }

  return (
    <div>
      {items.map((r) => (
        <div key={r.id} className="border-t border-[#eef1f2] py-4 first:border-t-0 first:pt-0">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <strong>{r.author}</strong>
            <span className="text-[13px] text-muted">{formatDate(r.createdAt)}</span>
          </div>
          <Stars value={r.stars} />
          {r.comment && <p className="mt-1.5">{r.comment}</p>}
        </div>
      ))}
      {total > items.length || hasMore ? (
        <div className="flex flex-col items-center gap-2 border-t border-[#eef1f2] pt-4">
          <p className="text-[13px] text-muted" aria-live="polite">
            Mostrando {items.length} de {total} {pluralize(total, 'avaliação', 'avaliações')}
          </p>
          <Button variant="ghost" size="sm" disabled={pending} onClick={more}>
            {pending ? 'Carregando…' : 'Ver mais avaliações'}
          </Button>
        </div>
      ) : null}
    </div>
  )
}
