import clsx from 'clsx'
import Link from 'next/link'
import { buttonClasses } from '@/components/ui/button'
import { pageItems, pageRange, type PageInfo } from '@/lib/pagination'

const num = 'min-w-10 pointer-coarse:min-w-11'

/**
 * Paginador por links (?pagina=N): funciona sem JavaScript, o botão voltar anda pelas páginas e cada página tem URL própria
 * (dá para compartilhar). Some quando cabe tudo em uma página. `href(n)` monta o endereço da página n.
 */
export function Pager({
  info,
  href,
  label = 'Paginação',
  className,
}: {
  info: PageInfo
  href: (page: number) => string
  label?: string
  className?: string
}) {
  if (info.pageCount <= 1) return null
  const { page, pageCount } = info
  const { from, to } = pageRange(info)
  const edge = buttonClasses({ variant: 'ghost', size: 'sm' })

  return (
    <nav aria-label={label} className={clsx('mt-6 flex flex-col items-center gap-3 print:hidden', className)}>
      <p className="text-[13px] text-muted">
        Mostrando {from}–{to} de {info.total}
      </p>
      <ul className="flex flex-wrap items-center justify-center gap-2">
        <li>
          {page > 1 ? (
            <Link href={href(page - 1)} rel="prev" prefetch={false} className={edge}>
              ← Anterior
            </Link>
          ) : (
            <span aria-disabled="true" className={clsx(edge, 'pointer-events-none opacity-50')}>
              ← Anterior
            </span>
          )}
        </li>
        {/* Celular: sem espaço para uma fileira de números. */}
        <li className="text-[13px] text-muted sm:hidden">
          Página {page} de {pageCount}
        </li>
        {pageItems(page, pageCount).map((it, i) => (
          <li key={it === 'gap' ? `gap-${i}` : it} className="hidden sm:block">
            {it === 'gap' ? (
              <span aria-hidden="true" className="px-1 text-muted">
                …
              </span>
            ) : it === page ? (
              <span aria-current="page" className={buttonClasses({ variant: 'primary', size: 'sm', className: num })}>
                {it}
              </span>
            ) : (
              <Link
                href={href(it)}
                prefetch={false}
                aria-label={`Ir para a página ${it}`}
                className={buttonClasses({ variant: 'ghost', size: 'sm', className: num })}
              >
                {it}
              </Link>
            )}
          </li>
        ))}
        <li>
          {page < pageCount ? (
            <Link href={href(page + 1)} rel="next" prefetch={false} className={edge}>
              Próxima →
            </Link>
          ) : (
            <span aria-disabled="true" className={clsx(edge, 'pointer-events-none opacity-50')}>
              Próxima →
            </span>
          )}
        </li>
      </ul>
    </nav>
  )
}
