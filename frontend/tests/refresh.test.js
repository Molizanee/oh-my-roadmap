// #56: voltar para a aba busca de novo os números da tela principal.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createReturnRefresh, refreshQuietly, returnGroups } from '../src/refresh.js'

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

function setup({ hidden = false, fail = false } = {}) {
  const state = { hidden, at: 0, calls: 0, release: null }
  const refresh = () => {
    state.calls += 1
    return new Promise((resolve, reject) => {
      state.release = () => (fail ? reject(new Error('sem rede')) : resolve())
    })
  }
  const onReturn = createReturnRefresh({ refresh, isHidden: () => state.hidden, now: () => state.at })
  return { state, onReturn }
}

test('foco e visibilidade juntos na mesma volta: uma busca só', async () => {
  const { state, onReturn } = setup()
  assert.equal(onReturn(), true) // visibilitychange
  assert.equal(onReturn(), false) // focus logo depois
  await tick()
  assert.equal(state.calls, 1)
  state.release()
  await tick()
  state.at = 200
  assert.equal(onReturn(), false) // ainda na mesma volta (menos de 1 s)
  state.at = 5000
  assert.equal(onReturn(), true) // nova volta
  await tick()
  assert.equal(state.calls, 2)
})

test('aba escondida não busca nada', async () => {
  const { state, onReturn } = setup({ hidden: true })
  for (let i = 0; i < 5; i += 1) {
    state.at += 10000
    assert.equal(onReturn(), false)
  }
  await tick()
  assert.equal(state.calls, 0)
})

test('busca que falha não lança erro e a próxima volta tenta de novo', async () => {
  const { state, onReturn } = setup({ fail: true })
  onReturn()
  await tick()
  state.release()
  await tick()
  state.at = 5000
  assert.equal(onReturn(), true)
  await tick()
  assert.equal(state.calls, 2)
})

test('falha mantém os números de antes; o que chegou é aplicado', async () => {
  const screen = { summary: 'antes', agenda: 'antes' }
  await refreshQuietly([
    { load: async () => { throw new Error('500') }, apply: (v) => { screen.summary = v } },
    { load: async () => 'depois', apply: (v) => { screen.agenda = v } },
  ])
  assert.deepEqual(screen, { summary: 'antes', agenda: 'depois' })
})

// Tela da aba B, com timer pausado, e o servidor depois de a aba A gravar uma sessão (dados fictícios).
function tabB({ overlay = false } = {}) {
  const timer = JSON.stringify({ itemId: 'i1', startedAt: 1900000000000, phase: 'paused', saved: false })
  const storage = new Map([['omr.timer', timer]])
  const screen = { roadmap: 'r0', summary: { today: 0 }, streak: { days: 0 }, plan: 'p0', error: 'velho', agenda: 'a0', agendaError: 'velho' }
  const calls = []
  const api = new Proxy({}, {
    get: (_t, name) => (...args) => {
      calls.push(name)
      const fresh = { roadmap: 'r1', summary: { today: 45 }, streak: { days: 1 }, plan: 'p1', agenda: 'a1' }
      return Promise.resolve(fresh[name])
    },
  })
  const set = Object.fromEntries(Object.keys(screen).map((k) => [k, (v) => { screen[k] = v }]))
  const groups = returnGroups({ api, set, overlayOpen: () => overlay, agendaTo: () => '2030-01-15' })
  return { storage, timer, screen, calls, groups }
}

test('volta para a aba B: card Hoje, sequência e números do topo trazem a sessão da aba A', async () => {
  const b = tabB()
  await refreshQuietly(b.groups)
  assert.deepEqual(b.screen, {
    roadmap: 'r1', summary: { today: 45 }, streak: { days: 1 }, plan: 'p1', error: '', agenda: 'a1', agendaError: '',
  })
  assert.deepEqual([...b.calls].sort(), ['agenda', 'plan', 'roadmap', 'streak', 'summary'])
})

test('timer intacto: a volta só lê da API e não toca no timer salvo', async () => {
  const b = tabB()
  await refreshQuietly(b.groups)
  assert.equal(b.storage.get('omr.timer'), b.timer)
  assert.ok(!('timer' in b.screen))
  assert.ok(b.calls.every((name) => !/session|item|timer/i.test(name)))
})

test('com Editar roadmap aberto, o plano fica como está', async () => {
  const b = tabB({ overlay: true })
  await refreshQuietly(b.groups)
  assert.equal(b.screen.plan, 'p0')
  assert.ok(!b.calls.includes('plan'))
  assert.equal(b.screen.summary.today, 45)
})
