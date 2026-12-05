import { describe, expect, it } from 'vitest'
import config from '../../next.config'

describe('Permissions-Policy', () => {
  it('libera a câmera só para o próprio site (senão o Android esconde "Câmera" no envio de fotos) e bloqueia o resto', async () => {
    const rules = await config.headers!()
    const value = rules.flatMap((r) => r.headers).find((h) => h.key === 'Permissions-Policy')?.value
    expect(value).toBeDefined()
    expect(value).toContain('camera=(self)')
    expect(value).toContain('microphone=()')
    expect(value).toContain('geolocation=()')
    // nunca aberta para terceiros (camera=*) nem negada para todos (camera=())
    expect(value).not.toMatch(/camera=(\(\)|\*)/)
  })
})
