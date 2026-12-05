import { describe, expect, it } from 'vitest'
import { searchParamsSchema } from './schemas'
import { reconcileSearchEcho, searchHref } from './search-url'

describe('reconcileSearchEcho', () => {
  it('eco de uma busca minha: não mexe no campo, mesmo com espaço no fim do que está digitado', () => {
    // Digitou "pintor " -> foi para a URL como "pintor" -> o servidor devolveu "pintor".
    expect(reconcileSearchEcho(['pintor'], 'pintor', 'pintor ')).toEqual({ pushed: [], sync: false })
  })

  it('eco atrasado: o usuário já digitou a próxima palavra e nada é reescrito', () => {
    expect(reconcileSearchEcho(['pintor'], 'pintor', 'pintor casa')).toEqual({ pushed: [], sync: false })
  })

  it('descarta os ecos anteriores ao que chegou, mantendo os que ainda estão a caminho', () => {
    expect(reconcileSearchEcho(['p', 'pi', 'pin'], 'pi', 'pint')).toEqual({ pushed: ['pin'], sync: false })
  })

  it('mudança externa (voltar/avançar, logo): realinha o campo com a URL', () => {
    expect(reconcileSearchEcho([], '', 'pintor')).toEqual({ pushed: [], sync: true })
    expect(reconcileSearchEcho(['pin'], 'faxina', 'pintor ')).toEqual({ pushed: [], sync: true })
  })

  it('sem busca minha pendente e URL igual ao campo (só o espaço difere): não mexe', () => {
    expect(reconcileSearchEcho([], 'pintor', ' pintor  ')).toEqual({ pushed: [], sync: false })
  })

  it('o texto que vai para a URL, depois do trim, é exatamente o que o servidor devolve em `q`', () => {
    for (const typed of ['pintor ', ' pintor', '  trocar chuveiro  ', 'ar  condicionado ']) {
      const sent = typed.trim()
      const url = new URL(searchHref({ q: sent, categoria: '', cidade: '', ordem: 'avaliacao' }), 'http://x')
      const echoed = searchParamsSchema.parse(Object.fromEntries(url.searchParams)).q
      expect(echoed).toBe(sent)
      expect(reconcileSearchEcho([sent], echoed, typed).sync).toBe(false)
    }
  })
})
