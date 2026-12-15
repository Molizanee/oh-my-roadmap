// #57: registro da sessão aberta no servidor e plano B quando o tópico sai. Dados de exemplo, fictícios.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createTimer, extend, finish, openSessionCalls, pause, removedText, resume } from '../src/timer.js'

const MIN = 60000
const T0 = Date.UTC(2030, 0, 7, 13, 0)
const ISO = new Date(T0).toISOString()
const item = { id: 'i1', title: 'Item A', node_id: 'n1', estimate_min: 120, left_min: 120, session_min: 45 }
const start = () => createTimer({ item, minutes: 45, day: '2030-01-07' }, T0)

test('começar registra a sessão; pausar e retomar atualizam o mesmo registro', () => {
  const t = start()
  assert.deepEqual(openSessionCalls(null, t), [
    { method: 'open', body: { started_at: ISO, item_id: 'i1', paused: false } },
  ])
  const p = pause(t, T0 + 5 * MIN)
  assert.deepEqual(openSessionCalls(t, p), [{ method: 'open', body: { started_at: ISO, item_id: 'i1', paused: true } }])
  const r = resume(p, T0 + 8 * MIN)
  assert.deepEqual(openSessionCalls(p, r), [{ method: 'open', body: { started_at: ISO, item_id: 'i1', paused: false } }])
  assert.deepEqual(openSessionCalls(r, { ...r }), []) // nada mudou: nenhum pedido
})

test('tempo esgotado e ainda não gravado: o registro fica (o tempo não está salvo)', () => {
  const t = start()
  assert.deepEqual(openSessionCalls(t, finish(t, T0 + 45 * MIN)), [])
  const p = pause(t, T0 + MIN)
  assert.deepEqual(openSessionCalls(p, finish(p, T0 + 2 * MIN)), [])
})

test('gravar, encerrar ou descartar apaga o registro', () => {
  const t = start()
  const done = { ...finish(t, T0 + 45 * MIN), saved: true }
  assert.deepEqual(openSessionCalls(finish(t, T0 + 45 * MIN), done), [{ method: 'close', startedAt: ISO }])
  assert.deepEqual(openSessionCalls(t, null), [{ method: 'close', startedAt: ISO }])
  assert.deepEqual(openSessionCalls(done, null), []) // já fechado ao gravar
})

test('+10 min abre uma sessão nova, com o próprio início', () => {
  const t = start()
  const done = { ...finish(t, T0 + 45 * MIN), saved: true }
  const more = extend(done, T0 + 46 * MIN)
  assert.deepEqual(openSessionCalls(done, more), [
    { method: 'open', body: { started_at: new Date(T0 + 46 * MIN).toISOString(), item_id: 'i1', paused: false } },
  ])
})

test('outra sessão no lugar: fecha a antiga antes de abrir a nova', () => {
  const a = start()
  const b = createTimer({ item: { ...item, id: 'i2' }, minutes: 45, day: '2030-01-07' }, T0 + MIN)
  assert.deepEqual(openSessionCalls(a, b).map((c) => c.method), ['close', 'open'])
})

test('plano B: diz que o tópico saiu e o que houve com o tempo', () => {
  const t = finish(start(), T0 + 32 * MIN)
  assert.equal(removedText(t),
    'O tópico desta sessão foi removido do roadmap. Os 32 min desta sessão não foram salvos, porque o item não existe mais.')
  assert.equal(removedText({ ...t, savedMinutes: 1 }),
    'O tópico desta sessão foi removido do roadmap. O 1 min desta sessão não foi salvo, porque o item não existe mais.')
})
