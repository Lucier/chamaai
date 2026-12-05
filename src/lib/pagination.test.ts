import { describe, expect, it } from 'vitest'
import { MAX_PAGE, PAGE_SIZE, pageInfo, pageItems, pageRange } from './pagination'
import { pageParamSchema, reviewsPageSchema } from './schemas'
import { searchHref } from './search-url'

describe('pageInfo', () => {
  it('calcula páginas, deslocamento e total', () => {
    expect(pageInfo(30, 12, 1)).toEqual({ page: 1, pageSize: 12, total: 30, pageCount: 3, offset: 0 })
    expect(pageInfo(30, 12, 3)).toEqual({ page: 3, pageSize: 12, total: 30, pageCount: 3, offset: 24 })
    expect(pageInfo(24, 12, 2).pageCount).toBe(2) // divisão exata: sem página vazia no fim
    expect(pageInfo(25, 12, 2).pageCount).toBe(3)
  })

  it('limita a página pedida ao intervalo válido (nunca devolve uma página inexistente)', () => {
    expect(pageInfo(30, 12, 99).page).toBe(3)
    expect(pageInfo(30, 12, 99).offset).toBe(24)
    expect(pageInfo(30, 12, 0).page).toBe(1)
    expect(pageInfo(30, 12, -5).page).toBe(1)
    expect(pageInfo(30, 12, Number.NaN).page).toBe(1)
    expect(pageInfo(30, 12, 2.9).page).toBe(2)
  })

  it('lista vazia tem 1 página e offset 0', () => {
    expect(pageInfo(0, 12, 7)).toEqual({ page: 1, pageSize: 12, total: 0, pageCount: 1, offset: 0 })
    expect(pageInfo(-3, 12, 1).total).toBe(0)
  })

  it('o deslocamento nunca passa do total (todas as combinações)', () => {
    for (let total = 0; total <= 60; total++) {
      for (let req = -2; req <= 30; req++) {
        const p = pageInfo(total, 10, req)
        expect(p.page).toBeGreaterThanOrEqual(1)
        expect(p.page).toBeLessThanOrEqual(p.pageCount)
        if (total > 0) expect(p.offset).toBeLessThan(total)
      }
    }
  })
})

describe('pageRange', () => {
  it('"13–24 de 30"', () => {
    expect(pageRange(pageInfo(30, 12, 2))).toEqual({ from: 13, to: 24 })
    expect(pageRange(pageInfo(30, 12, 3))).toEqual({ from: 25, to: 30 }) // última página, incompleta
    expect(pageRange(pageInfo(0, 12, 1))).toEqual({ from: 0, to: 0 })
  })
})

describe('pageItems (números do paginador)', () => {
  it('poucas páginas: mostra todas', () => {
    expect(pageItems(1, 1)).toEqual([1])
    expect(pageItems(2, 5)).toEqual([1, 2, 3, 4, 5])
    expect(pageItems(4, 7)).toEqual([1, 2, 3, 4, 5, 6, 7])
  })

  it('muitas páginas: primeira, última e vizinhas, com reticências nos buracos', () => {
    expect(pageItems(1, 20)).toEqual([1, 2, 3, 4, 'gap', 20])
    expect(pageItems(10, 20)).toEqual([1, 'gap', 9, 10, 11, 'gap', 20])
    expect(pageItems(20, 20)).toEqual([1, 'gap', 17, 18, 19, 20])
  })

  it('para toda combinação: tem a atual, a primeira e a última, em ordem, sem repetir e sem "…" cobrindo uma página só', () => {
    for (let count = 1; count <= 60; count++) {
      for (let page = 1; page <= count; page++) {
        const items = pageItems(page, count)
        const nums = items.filter((i): i is number => i !== 'gap')
        expect(nums).toContain(page)
        expect(nums[0]).toBe(1)
        expect(nums[nums.length - 1]).toBe(count)
        expect(nums).toEqual([...new Set(nums)].sort((a, b) => a - b))
        items.forEach((it, i) => {
          if (it !== 'gap') return
          const before = items[i - 1]
          const after = items[i + 1]
          expect(typeof before).toBe('number')
          expect(typeof after).toBe('number')
          expect((after as number) - (before as number)).toBeGreaterThan(2) // um buraco de 1 página mostra o número
        })
        expect(items.length).toBeLessThanOrEqual(9) // cabe numa linha
      }
    }
  })
})

describe('parâmetros de página da URL', () => {
  it('?pagina= válido passa; lixo vira a página 1', () => {
    expect(pageParamSchema.parse('3')).toBe(3)
    for (const bad of [undefined, '', 'abc', '0', '-2', '2.5', ['2', '3'], String(MAX_PAGE + 1), 'NaN', 'Infinity']) {
      expect(pageParamSchema.parse(bad)).toBe(1)
    }
  })

  it('"ver mais avaliações" recusa página inválida (virar a 1 duplicaria avaliações)', () => {
    const id = '0b9d5f64-3b0e-4d4e-9d63-7d1f4f2d3a11'
    expect(reviewsPageSchema.safeParse({ providerId: id, page: 2 }).success).toBe(true)
    for (const page of [0, -1, 1.5, '2', null, undefined, MAX_PAGE + 1]) {
      expect(reviewsPageSchema.safeParse({ providerId: id, page }).success).toBe(false)
    }
    expect(reviewsPageSchema.safeParse({ providerId: 'x', page: 2 }).success).toBe(false)
  })
})

describe('searchHref com página', () => {
  const f = { q: 'pintor', categoria: '', cidade: '', ordem: 'avaliacao' as const }
  it('a página 1 não aparece na URL; as outras, sim', () => {
    expect(searchHref(f)).toBe('/?q=pintor')
    expect(searchHref(f, 1)).toBe('/?q=pintor')
    expect(searchHref(f, 3)).toBe('/?q=pintor&pagina=3')
    expect(searchHref({ ...f, q: '' }, 2)).toBe('/?pagina=2')
  })
})

describe('tamanhos de página', () => {
  it('são inteiros positivos e razoáveis', () => {
    for (const n of Object.values(PAGE_SIZE)) {
      expect(Number.isInteger(n)).toBe(true)
      expect(n).toBeGreaterThanOrEqual(5)
      expect(n).toBeLessThanOrEqual(50)
    }
  })
})
