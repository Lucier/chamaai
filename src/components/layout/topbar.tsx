import Link from 'next/link'
import { WrenchIcon } from '@/components/ui/icons'
import { NavTabs } from './nav-tabs'

export function Topbar() {
  return (
    // Celular: o header é "sticky" com top negativo igual à altura da linha do logo (h-12). Ao rolar, o logo sai
    // da tela e só as abas ficam coladas no topo (~57px em vez de ~100px de tela perdida). No desktop volta ao normal.
    <header className="sticky -top-12 z-40 border-b border-line bg-white/95 backdrop-blur-md backdrop-saturate-150 md:top-0 print:hidden">
      <div className="mx-auto flex w-full max-w-[1200px] flex-col items-stretch px-0 pb-2 md:min-h-[66px] md:flex-row md:items-center md:justify-between md:gap-4 md:px-4 md:py-0">
        <div className="flex items-center justify-center md:justify-start">
          <Link
            href="/"
            aria-label="Chama Aí — início"
            className="flex h-12 items-center justify-center gap-2.5 text-[19px] font-bold tracking-[-0.02em] text-ink no-underline md:h-auto md:min-h-11 md:justify-start"
          >
            <span className="grid size-9 place-items-center rounded-[10px] bg-[linear-gradient(135deg,#0f6b73,#14919b)] text-white">
              <WrenchIcon className="size-5" />
            </span>
            <span>
              Chama <b className="text-accent">Aí</b>
            </span>
          </Link>
        </div>
        <NavTabs />
      </div>
    </header>
  )
}
