// PR E do #47: link do roadmap.sh. Link inventado ("exemplo"); nada vem do site.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { NOT_ROADMAP_SH, ROADMAP_LINK_MAX, roadmapLinkError, roadmapLinkOk } from '../src/importer.js'
import { itemLinkLabel } from '../src/today.js'

const RS = 'https://roadmap.sh/exemplo'

test('link do roadmap.sh: aceito só https://roadmap.sh/...', () => {
  for (const ok of [RS, `  ${RS}  `, 'https://roadmap.sh/exemplo?aba=1#topo', 'https://roadmap.sh/']) {
    assert.equal(roadmapLinkError(ok), '', ok)
    assert.equal(roadmapLinkOk(ok), true, ok)
  }
})

test('link vazio não é erro, mas não deixa continuar', () => {
  for (const empty of ['', '   ', undefined, null]) {
    assert.equal(roadmapLinkError(empty), '')
    assert.equal(roadmapLinkOk(empty), false)
  }
})

test('link de outro site, sem https, com espaço, controle ou longo demais é recusado', () => {
  const bad = [
    'http://roadmap.sh/exemplo', 'https://roadmap.sh', 'https://exemplo.invalid/roadmap.sh/x',
    'https://roadmap.sh.exemplo.invalid/x', 'https://roadmap.sh@exemplo.invalid/x', 'https://roadmap.sh:8443/x',
    'https://ROADMAP.SH/x', 'https://roadmap.sh/a b', 'https://roadmap.sh/a\tb', 'https://roadmap.sh/a\u0000b',
    'https://roadmap.sh/a\u007fb', 'https://roadmap.sh/a b', 'javascript:alert(1)//https://roadmap.sh/',
    `https://roadmap.sh/${'a'.repeat(ROADMAP_LINK_MAX)}`,
  ]
  for (const value of bad) {
    assert.equal(roadmapLinkError(value), NOT_ROADMAP_SH, value)
    assert.equal(roadmapLinkOk(value), false, value)
  }
  assert.match(NOT_ROADMAP_SH, /cole o texto na aba "Colar texto"/)
})

test('atalho do item: "Abrir no roadmap.sh" só para o site roadmap.sh', () => {
  assert.equal(itemLinkLabel(RS), 'Abrir no roadmap.sh')
  assert.equal(itemLinkLabel('https://exemplo.invalid/aula-3'), 'Abrir link')
  assert.equal(itemLinkLabel('https://roadmap.sh.exemplo.invalid/x'), 'Abrir link')
  assert.equal(itemLinkLabel('https://www.roadmap.sh/x'), 'Abrir link')
  assert.equal(itemLinkLabel('não é link'), 'Abrir link')
})

function sources(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return sources(path)
    return /\.(js|jsx)$/.test(name) ? [path] : []
  })
}

test('o front nunca acessa um site: só o api.js faz pedidos, e só para /api', () => {
  const src = new URL('../src/', import.meta.url).pathname
  const calls = /\bfetch\s*\(|XMLHttpRequest|\bWebSocket\b|\bEventSource\b|sendBeacon|\bimport\s*\(/
  for (const path of sources(src)) {
    const code = readFileSync(path, 'utf8')
    if (path.endsWith('/api.js')) continue
    assert.doesNotMatch(code, calls, path)
  }
  const api = readFileSync(join(src, 'api.js'), 'utf8')
  assert.equal(api.match(/\bfetch\s*\(/g).length, 1)
  assert.ok(api.includes('fetch(`/api${path}`'))
  assert.doesNotMatch(api, /XMLHttpRequest|WebSocket|EventSource|sendBeacon|roadmap\.sh/)
})
