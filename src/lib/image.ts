import { MAX_PHOTO_BYTES, MAX_PHOTO_PICK_BYTES, MAX_PHOTO_PICK_PIXELS } from './constants'

const MB = 1024 * 1024
const FAILED = 'Não foi possível processar a foto.'

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('Arquivo de imagem inválido.'))
    img.src = url
  })
}

const toJpeg = (canvas: HTMLCanvasElement, quality: number) =>
  new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality))

/**
 * Reduz a foto no navegador (lado máximo + JPEG) para o envio e o carregamento ficarem rápidos.
 * Recusa de cara o que seria pesado demais para decodificar (arquivo ou resolução gigantes) e só devolve um
 * resultado que caiba em MAX_PHOTO_BYTES, o mesmo teto que o servidor aplica.
 */
export async function compressImage(file: File, maxSide = 1280, quality = 0.8): Promise<Blob> {
  if (file.size > MAX_PHOTO_PICK_BYTES) {
    throw new Error(`A foto passa de ${MAX_PHOTO_PICK_BYTES / MB} MB. Escolha uma menor.`)
  }
  const url = URL.createObjectURL(file)
  try {
    const img = await loadImage(url)
    if (img.naturalWidth * img.naturalHeight > MAX_PHOTO_PICK_PIXELS) {
      throw new Error('A resolução da foto é alta demais. Escolha outra ou reduza o tamanho dela.')
    }
    const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight))
    const w = Math.round(img.naturalWidth * scale)
    const h = Math.round(img.naturalHeight * scale)
    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error(FAILED)
    ctx.fillStyle = '#fff' // PNG com transparência vira fundo branco no JPEG
    ctx.fillRect(0, 0, w, h)
    ctx.drawImage(img, 0, 0, w, h)

    const blob = await toJpeg(canvas, quality)
    if (!blob) throw new Error(FAILED)
    // Medido: com 1280 px e qualidade 0,8, o pior caso (ruído puro, imagem quadrada) fica em ~0,85 MiB, sob o teto de
    // 1 MiB; uma foto de verdade fica em 150–500 KB. Então não há "segunda tentativa": isto só protege contra mudar
    // maxSide/quality sem rever o teto (que existe para o cadastro caber nos 4,5 MB de uma requisição da Vercel).
    if (blob.size > MAX_PHOTO_BYTES) {
      throw new Error(`Não consegui deixar esta foto abaixo de ${MAX_PHOTO_BYTES / MB} MB.`)
    }
    return blob
  } finally {
    URL.revokeObjectURL(url)
  }
}
