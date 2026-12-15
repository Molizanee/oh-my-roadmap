// Medidas da sessão (#50) que dependem só do CSS. Os testes rodam sem navegador (node --test), então
// conferem as regras; as larguras reais foram medidas no navegador.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const css = (name) => readFileSync(new URL(`../src/components/${name}`, import.meta.url), 'utf8')
/** O trecho do @media pedido, até o próximo @media ou o fim do arquivo. */
const media = (text, query) => text.split('@media ').find((part) => part.startsWith(query)) ?? ''

test('no computador, a linha do relógio cresce com 100:00 ou mais e não passa por baixo do +10 min', () => {
  const wide = media(css('SessionAdjust.css'), '(min-width: 641px)')
  assert.match(wide, /grid-template-columns: auto minmax\(max-content, 1fr\) auto/)
  assert.match(wide, /width: max-content; min-width: 100%/)
})

test('no celular, "Sessão de N min" tem 44px de altura para o toque', () => {
  const phone = media(css('DurationPicker.css'), '(max-width: 640px)')
  assert.match(phone, /\.dur-trigger \{ height: 44px; \}/)
})
