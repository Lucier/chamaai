'use client'

import { useEffect, useId, useRef, useState, type ChangeEvent } from 'react'
import { buttonClasses } from '@/components/ui/button'

/**
 * Botão "Escolher fotos". Em tela de toque, abre duas opções: tirar a foto agora (câmera) ou escolher da galeria.
 * O seletor de arquivos do Android não oferece a câmera de forma confiável quando aceita várias fotos, e o atributo
 * `capture` abre direto o app da câmera, então cada opção tem o seu próprio campo de arquivo (escondido).
 * Em computador (ponteiro preciso) o `capture` é ignorado: o botão abre o seletor de arquivos direto, sem menu.
 */
export function PhotoPicker({
  onChange,
  disabled,
  busyLabel,
}: {
  /** Recebe o campo de arquivo que mudou (galeria ou câmera); quem chama lê `files` e limpa o `value`. */
  onChange: (e: ChangeEvent<HTMLInputElement>) => void
  disabled: boolean
  /** Texto do botão enquanto as fotos são reduzidas. */
  busyLabel: string
}) {
  const [openRaw, setOpen] = useState(false)
  // Enquanto as fotos são reduzidas o botão fica desligado e o menu não aparece (ele já fecha ao escolher uma opção).
  const open = openRaw && !disabled
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const firstRef = useRef<HTMLButtonElement>(null)
  const galleryRef = useRef<HTMLInputElement>(null)
  const cameraRef = useRef<HTMLInputElement>(null)
  const panelId = useId()

  // Aberto: Esc fecha (e devolve o foco ao botão), tocar fora fecha, e o foco vai para a primeira opção.
  useEffect(() => {
    if (!open) return
    firstRef.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      setOpen(false)
      triggerRef.current?.focus()
    }
    const onPointer = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', onPointer)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', onPointer)
    }
  }, [open])

  function onTrigger() {
    if (window.matchMedia('(pointer: coarse)').matches) setOpen((o) => !o)
    else galleryRef.current?.click()
  }

  function choose(input: HTMLInputElement | null) {
    setOpen(false)
    input?.click()
  }

  return (
    <div ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        onClick={onTrigger}
        disabled={disabled}
        aria-haspopup="true"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        className="block w-full cursor-pointer rounded-xl border-[1.5px] border-dashed border-[#c9d3d6] bg-[#fafbfc] p-5 text-center transition hover:border-primary hover:bg-primary-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-default disabled:opacity-70 disabled:hover:border-[#c9d3d6] disabled:hover:bg-[#fafbfc]"
      >
        <strong className="text-primary">{disabled ? busyLabel : '📷 Toque para escolher fotos'}</strong>
        <span className="mt-1 block text-[13px] text-muted">
          As fotos são reduzidas automaticamente para o app carregar rápido.
        </span>
      </button>

      {open && (
        <div
          id={panelId}
          role="group"
          aria-label="Como adicionar a foto"
          className="mt-2 grid gap-2 rounded-xl border border-line bg-white p-2 shadow-lift"
        >
          <button
            ref={firstRef}
            type="button"
            onClick={() => choose(cameraRef.current)}
            className={buttonClasses({ variant: 'ghost', block: true })}
          >
            📸 Tirar foto agora
          </button>
          <button
            type="button"
            onClick={() => choose(galleryRef.current)}
            className={buttonClasses({ variant: 'ghost', block: true })}
          >
            🖼️ Escolher da galeria
          </button>
        </div>
      )}

      {/* Campos de arquivo escondidos: o `click()` do botão acima abre o seletor / a câmera. */}
      <input
        ref={galleryRef}
        type="file"
        accept="image/*"
        multiple
        hidden
        tabIndex={-1}
        onChange={onChange}
        disabled={disabled}
      />
      <input
        ref={cameraRef}
        type="file"
        accept="image/*"
        capture="environment"
        hidden
        tabIndex={-1}
        onChange={onChange}
        disabled={disabled}
      />
    </div>
  )
}
