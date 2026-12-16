// Teclado da tela "Conteúdo e ordem" (#51): Enter e Esc nas perguntas (B19 e B20) e o desligado que parece
// desligado (B21). Sem navegador no node --test: as teclas são simuladas e o JSX e o CSS são lidos como texto.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { escapeStack } from '../src/escape.js'
import { hoursKey, stopHeldEnter } from '../src/queue.js'

const read = (name) => readFileSync(new URL(`../src/components/${name}`, import.meta.url), 'utf8')
const SCREEN = read('ContentScreen.jsx')
const BLOCKS = read('ContentBlocks.jsx')
const CSS = read('ContentScreen.css')

/** Uma tecla, com o registro do que o código fez com ela. `target`: o elemento que recebeu a tecla. */
function press(key, { repeat = false, step = false } = {}) {
  const did = []
  return {
    did, key, repeat,
    target: { closest: (sel) => (step && sel === '.cq-step' ? {} : null) },
    currentTarget: { blur: () => did.push('blur') },
    preventDefault: () => did.push('preventDefault'),
    stopPropagation: () => did.push('stopPropagation'),
  }
}

test('B19: Enter nas horas sai do campo uma vez e não chega ao "Cancelar" da pergunta', () => {
  const e = press('Enter')
  hoursKey(e, () => assert.fail('Enter não desfaz o valor'))
  assert.deepEqual(e.did, ['preventDefault', 'blur'])
  const held = press('Enter', { repeat: true })
  hoursKey(held, () => assert.fail('Enter não desfaz o valor'))
  assert.deepEqual(held.did, ['preventDefault'])
})

test('Esc nas horas desfaz antes de sair do campo; as outras teclas seguem normais', () => {
  const e = press('Escape')
  hoursKey(e, () => e.did.push('cancel'))
  assert.deepEqual(e.did, ['stopPropagation', 'cancel', 'blur'])
  for (const key of ['Tab', '5', ',']) {
    const other = press(key)
    hoursKey(other, () => assert.fail(key))
    assert.deepEqual(other.did, [])
  }
})

test('B19: Enter segurado não aciona botão nem envia de novo; o primeiro Enter e os botões − e + seguem normais', () => {
  const handled = (key, opts) => {
    const e = press(key, opts)
    stopHeldEnter(e)
    return e.did
  }
  assert.deepEqual(handled('Enter', { repeat: true }), ['preventDefault'])
  assert.deepEqual(handled('Enter'), [])
  assert.deepEqual(handled('Enter', { repeat: true, step: true }), [])
  assert.deepEqual(handled('ArrowDown', { repeat: true }), [])
  assert.match(SCREEN, /window\.addEventListener\('keydown', q\.stopHeldEnter, true\)/)
  assert.match(SCREEN, /const onKey = \(e\) => q\.hoursKey\(e,/)
})

test('B19: depois da pergunta o foco volta para quem a abriu, e nas horas, para o campo', () => {
  assert.match(SCREEN, /return \(\) => opener\?\.focus\(\)/)
  assert.match(SCREEN, /focusBack\.current = item\.id\n\s+return ask\(q\.hoursDialog\(item, hours\)/)
  assert.match(SCREEN, /if \(document\.activeElement === document\.body\) inputRef\.current\?\.focus\(\)/)
})

/** Janela de mentira, só com o que a pilha usa. `press` aperta uma tecla e diz se ela passou das
    camadas (e chegaria à tela). O EventTarget do Node 22 não remove listener com `true`, os navegadores sim. */
function fakeWindow() {
  const listeners = new Set()
  const id = (type, fn, capture) => {
    assert.deepEqual([type, capture], ['keydown', true])
    return fn
  }
  const press = (key, repeat = false) => {
    let passed = true
    for (const fn of listeners) fn({ key, repeat, stopPropagation: () => { passed = false } })
    return passed
  }
  return {
    target: {
      addEventListener: (...args) => listeners.add(id(...args)),
      removeEventListener: (...args) => listeners.delete(id(...args)),
    },
    press,
    esc: (repeat) => press('Escape', repeat),
  }
}

test('B20: Esc na pergunta fecha só a pergunta; o formulário fica até o próximo Esc', () => {
  const { target, esc } = fakeWindow()
  const layers = escapeStack()
  const closed = []
  const layer = (name) => {
    const leave = layers.enter(() => { closed.push(name); leave() }, target)
  }
  layer('formulário')
  layer('pergunta')
  assert.equal(esc(), false)
  assert.deepEqual(closed, ['pergunta'])
  assert.equal(esc(true), false) // segurar Esc não passa para o formulário
  assert.deepEqual(closed, ['pergunta'])
  assert.equal(esc(), false)
  assert.deepEqual(closed, ['pergunta', 'formulário'])
  assert.equal(esc(), true) // sem camada aberta, o Esc é da tela
})

test('B20: a camada de baixo pode sair antes da de cima, e as outras teclas passam', () => {
  const { target, press, esc } = fakeWindow()
  const layers = escapeStack()
  const closed = []
  const leaveMenu = layers.enter(() => closed.push('menu'), target)
  const leaveDialog = layers.enter(() => closed.push('pergunta'), target)
  leaveMenu()
  esc()
  assert.deepEqual(closed, ['pergunta'])
  assert.equal(press('a'), true)
  leaveDialog()
  assert.equal(esc(), true)
  assert.deepEqual(closed, ['pergunta'])
  assert.match(BLOCKS, /const layers = escapeStack\(\)\nexport function useEscape/)
  assert.match(BLOCKS, /layers\.enter\(\(\) => ref\.current\(\), window\)/)
  assert.match(SCREEN, /e\.key === 'Escape' && !e\.repeat && close\(\)/) // segurar Esc não fecha a tela
})

test('B21: no menu e no formulário, a ação desligada não fica com a cor de ligada', () => {
  const off = CSS.match(/^(.*:disabled.*) \{ color: var\(--color-muted\); cursor: default; \}$/m)?.[1] ?? ''
  assert.ok(off.includes('.cq .ct-menu button:disabled'), 'menu') // vale mais que .ct-menu button.danger
  assert.ok(off.includes('.cq .cq-remove-text:disabled'), 'formulário')
})
