// Achados do QA do #60 corrigidos no PR E: acesso ao importador pelo card de Roadmaps (B1, B2),
// aviso do "Continuar" desligado e .markdown citado na área de soltar.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { EMPTY_LINK, EMPTY_PASTE, sourceHint } from '../src/importer.js'

const src = (path) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8')

test('texto vazio, só com espaço ou NBSP explica o Continuar desligado', () => {
  for (const blank of ['', '   ', '  ', '　', ' \n\t ']) {
    assert.equal(sourceHint('paste', blank, ''), EMPTY_PASTE)
    assert.equal(sourceHint('link', blank, 'https://roadmap.sh/exemplo'), EMPTY_PASTE)
  }
  assert.equal(sourceHint('paste', '- Tópico 1', ''), '')
  assert.equal(sourceHint('link', '- Tópico 1', ''), EMPTY_LINK)
  assert.equal(sourceHint('link', '- Tópico 1', 'https://roadmap.sh/exemplo'), '')
  assert.equal(sourceHint('file', '', ''), '')
})

test('o card "Criar outro roadmap" abre o importador, sem "Em breve"', () => {
  const list = src('components/RoadmapList.jsx')
  assert.ok(!list.includes('Em breve'))
  assert.match(list, /className="btn-text rl-link" onClick=\{onImport\}/)
  assert.match(src('App.jsx'), /onImport=\{openImport\}\s+busy=\{!plan\}/)
})

test('a área de soltar cita todos os tipos aceitos', () => {
  assert.match(src('components/ImportScreen.jsx'), /Aceita \.md, \.markdown, \.txt e \.json/)
})
