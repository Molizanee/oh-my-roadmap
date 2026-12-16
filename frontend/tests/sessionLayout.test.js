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

test('no celular, o toque em qualquer parte da caixa do campo "Outro" abre o campo (B22)', () => {
  const styles = css('SessionLengthField.css')
  const jsx = css('SessionLengthField.jsx')
  const label = jsx.match(/<label className=\{`sl-field[\s\S]*?<\/label>/)?.[0] ?? ''
  assert.match(label, /^<label [^>]*htmlFor="rf-sessao-outro">/)
  assert.match(label, /<input ref=\{otherRef\} id="rf-sessao-outro"/)
  assert.match(label, /<span className="sl-suffix"/)
  assert.match(styles, /\.sl-input \{[^}]*align-self: stretch;/)
  assert.match(media(styles, '(max-width: 640px)'), /\.sl-field \{ width: 100%; height: 44px; \}/)
})
