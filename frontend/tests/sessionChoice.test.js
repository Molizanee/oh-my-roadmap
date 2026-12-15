// Duração da sessão (#50): padrão do roadmap, escolha antes de começar e escolha salva até começar.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  CHOICE_KEY, chosenDefault, clearChoice, defaultChoice, effectiveMinutes, footerText, loadChoice, parseMinutes,
  saveChoice, sessionOptions, triggerText,
} from '../src/sessionChoice.js'

function memoryStorage(initial = {}) {
  const data = new Map(Object.entries(initial))
  return {
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => data.set(k, String(v)),
    removeItem: (k) => data.delete(k),
    data,
  }
}

const broken = {
  getItem: () => { throw new Error('bloqueado') },
  setItem: () => { throw new Error('bloqueado') },
  removeItem: () => { throw new Error('bloqueado') },
}

test('valor livre: só minutos inteiros de 5 a 180, com a mensagem em português', () => {
  assert.deepEqual(parseMinutes('5'), { minutes: 5 })
  assert.deepEqual(parseMinutes(' 180 '), { minutes: 180 })
  assert.deepEqual(parseMinutes('050'), { minutes: 50 })
  for (const bad of ['', '4', '181', '0', '-5', '45,5', '45.5', '4e1', '45 min', 'abc', '+45', null, undefined]) {
    assert.deepEqual(parseMinutes(bad), { error: 'Use um valor de 5 a 180 min.' }, String(bad))
  }
  // Antes de começar, o teto é o que falta no item.
  assert.deepEqual(parseMinutes('40', 32), { error: 'Use um valor de 5 a 32 min.' })
  assert.deepEqual(parseMinutes('32', 32), { minutes: 32 })
})

test('padrão salvo vira um botão ou "Outro" com o número', () => {
  assert.deepEqual(defaultChoice(45), { choice: '45', other: '' })
  assert.deepEqual(defaultChoice(90), { choice: '90', other: '' })
  assert.deepEqual(defaultChoice(50), { choice: 'other', other: '50' })
  assert.deepEqual(defaultChoice(undefined), { choice: '45', other: '' }) // plano sem o campo: 45
  assert.deepEqual(defaultChoice(500), { choice: '45', other: '' })
  assert.deepEqual(chosenDefault({ choice: '25', other: '' }), { minutes: 25 })
  assert.deepEqual(chosenDefault({ choice: 'other', other: '120' }), { minutes: 120 })
  assert.deepEqual(chosenDefault({ choice: 'other', other: '' }), { error: 'Use um valor de 5 a 180 min.' })
})

test('opções antes de começar: padrão marcado, maiores que o item desligadas e "o que falta" primeiro', () => {
  const wide = sessionOptions(45, 240)
  assert.equal(wide.max, 180)
  assert.equal(wide.fixed, null)
  assert.deepEqual(wide.rows.map((r) => [r.minutes, r.isDefault, r.disabled]), [
    [25, false, false], [45, true, false], [60, false, false], [90, false, false],
  ])
  const custom = sessionOptions(50, 240)
  assert.deepEqual(custom.rows.map((r) => r.minutes), [25, 45, 50, 60, 90])
  assert.equal(custom.rows.find((r) => r.isDefault).minutes, 50)

  const short = sessionOptions(45, 32)
  assert.equal(short.max, 32)
  assert.deepEqual(short.rows.map((r) => [r.label, r.disabled]), [
    ['32 min · o que falta', false], ['25 min', false], ['45 min', true], ['60 min', true], ['90 min', true],
  ])
  // O que falta já é um dos botões: sem a linha extra.
  assert.equal(sessionOptions(45, 60).rows[0].label, '25 min')
  // Menos de 5 min no item: sem escolha.
  assert.deepEqual(sessionOptions(45, 3), { max: 3, fixed: 3, rows: [] })
})

test('minutos da sessão: a escolha ou o padrão, sem passar do que falta', () => {
  assert.equal(effectiveMinutes(null, 45, 240), 45)
  assert.equal(effectiveMinutes(90, 45, 240), 90)
  assert.equal(effectiveMinutes(90, 45, 40), 40)
  assert.equal(effectiveMinutes(null, 60, 20), 20)
  assert.equal(effectiveMinutes(25, 45, 3), 3)
  assert.equal(effectiveMinutes(null, undefined, 240), 45)
  assert.equal(triggerText(25), 'Sessão de 25 min')
  assert.equal(footerText(60), 'Vale só para esta sessão. O padrão continua 60 min.')
})

test('a escolha antes de começar sobrevive à recarga, só para o mesmo item', () => {
  const storage = memoryStorage()
  saveChoice(storage, 'i1', 25)
  assert.equal(loadChoice(storage, 'i1'), 25)
  assert.equal(loadChoice(storage, 'i2'), null) // outro item volta ao padrão
  saveChoice(storage, 'i1', 4) // inválido: não grava
  assert.equal(loadChoice(storage, 'i1'), 25)
  clearChoice(storage)
  assert.equal(loadChoice(storage, 'i1'), null)
  for (const raw of ['{', 'null', '"x"', '{"itemId":"i1","minutes":181}', '{"itemId":"i1","minutes":"25"}']) {
    assert.equal(loadChoice(memoryStorage({ [CHOICE_KEY]: raw }), 'i1'), null, raw)
  }
})

test('sem localStorage, a escolha não quebra a tela', () => {
  assert.equal(loadChoice(broken, 'i1'), null)
  assert.doesNotThrow(() => saveChoice(broken, 'i1', 25))
  assert.doesNotThrow(() => clearChoice(broken))
})
