// Regras do timer da sessão (MOL-87). Dados de exemplo, no formato de /api/agenda.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  LOCK_NAME, STORAGE_KEY, adjustLimits, adjustTimer, clock, createTimer, elapsed, finish, finishAndSave, isExpired, leftAfterText, legend,
  loadTimer, notificationState, pause, pausedFor, positionInToday, remaining, resume, saveTimer, sessionLength,
  wholeMinutes, zonedIso,
} from '../src/timer.js'

const MIN = 60000
const SEC = 1000
const T0 = Date.UTC(2026, 11, 14, 13, 0) // 10:00 em São Paulo

function item(over = {}) {
  return {
    id: 'i1', title: 'Item A', node_id: 'n1', node_title: 'Tópico A', section_id: 'swe', status: 'pending',
    estimate_min: 180, minutes: 90, studied_min: 0, left_min: 180, session_min: 45, ...over,
  }
}

function timer(over = {}, itemOver = {}) {
  return {
    ...createTimer({ item: item(itemOver), minutes: 45, day: '2026-12-14', section: 'SWE', position: { index: 2, total: 8 } }, T0),
    ...over,
  }
}

function memoryStorage(initial = {}) {
  const data = new Map(Object.entries(initial))
  return {
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => data.set(k, String(v)),
    removeItem: (k) => data.delete(k),
    data,
  }
}

function recorder() {
  const calls = []
  const post = async (payload) => {
    calls.push(payload)
    return { id: calls.length }
  }
  return { calls, post }
}

test('sessão com a duração escolhida, ou menos quando o item tem menos (#50)', () => {
  assert.equal(sessionLength(item(), 45), 45)
  assert.equal(sessionLength(item({ left_min: 20, session_min: 20 }), 20), 20)
  assert.equal(sessionLength(item({ session_min: 30 }), undefined), 30) // sem escolha, vale o session_min do item
  assert.equal(sessionLength(item(), 90), 90) // a escolha de 90 min não é cortada em 45
  assert.equal(sessionLength(item({ left_min: 600 }), 180), 180)
  assert.equal(sessionLength(item({ left_min: 600 }), 240), 180) // nunca passa de 180
  assert.equal(sessionLength(item({ left_min: 60 }), 90), 60) // nunca passa do que falta no item
  assert.equal(sessionLength(item({ left_min: 0, session_min: 0 }), 0), 0)
  assert.equal(sessionLength(item({ left_min: 12.7, session_min: undefined }), undefined), 12)
})

test('−10 min: desligado quando o timer ficaria abaixo de 1 min (#50)', () => {
  const t = timer() // 45 min, item com 180 por fazer
  assert.equal(adjustLimits(t, T0 + 34 * MIN).minus.enabled, true) // faltam 11 min
  const tight = adjustLimits(t, T0 + 34 * MIN + SEC) // faltam 10:59
  assert.equal(tight.minus.enabled, false)
  assert.equal(tight.minus.reason, 'O timer não fica abaixo de 1 min.')
  const less = adjustTimer(t, T0 + 34 * MIN, -1)
  assert.equal(less.durationMs, 35 * MIN)
  assert.equal(remaining(less, T0 + 34 * MIN), MIN) // fica 1 min no relógio
  assert.equal(adjustTimer(t, T0 + 34 * MIN + SEC, -1), t) // o clique não muda nada
})

test('+10 min: soma 10, ou só o que falta até o item acabar, e desliga quando a sessão cobre o item (#50)', () => {
  const t = timer({}, { left_min: 52 }) // 45 min de sessão, faltam 52 no item
  const near = adjustLimits(t, T0)
  assert.equal(near.plus.enabled, true)
  assert.equal(near.plus.label, '+7 min')
  const more = adjustTimer(t, T0, 1)
  assert.equal(more.durationMs, 52 * MIN)
  const full = adjustLimits(more, T0)
  assert.equal(full.plus.enabled, false)
  assert.equal(full.plus.label, '+10 min')
  assert.equal(full.plus.reason, 'A sessão já cobre o que falta no item.')
  assert.equal(adjustTimer(more, T0, 1), more)
  assert.equal(adjustLimits(timer(), T0).plus.label, '+10 min') // longe do limite, soma 10
  assert.equal(adjustTimer(timer(), T0, 1).durationMs, 55 * MIN)
  // Sem o que falta no item (timer antigo), o teto é 180 min.
  const old = timer({ leftBeforeMin: null, durationMs: 175 * MIN })
  assert.equal(adjustLimits(old, T0).plus.label, '+5 min')
})

test('±10 muda só a duração: pausa, minutos contados e início continuam (#50)', () => {
  const paused = pause(timer(), T0 + 20 * MIN)
  const limits = adjustLimits(paused, T0 + 60 * MIN) // pausado, o relógio não anda
  assert.equal(limits.minus.enabled, true)
  const less = adjustTimer(paused, T0 + 60 * MIN, -1)
  assert.deepEqual({ ...less, durationMs: paused.durationMs }, paused)
  assert.equal(remaining(less, T0 + 60 * MIN), 15 * MIN)
  const more = adjustTimer(paused, T0 + 60 * MIN, 1)
  assert.deepEqual({ ...more, durationMs: paused.durationMs }, paused)
  assert.equal(remaining(more, T0 + 60 * MIN), 35 * MIN)
})

test('±10 desligado depois do fim (#50)', () => {
  const done = finish(timer(), T0 + 45 * MIN)
  const limits = adjustLimits(done, T0 + 45 * MIN)
  assert.equal(limits.minus.enabled, false)
  assert.equal(limits.plus.enabled, false)
  assert.equal(adjustTimer(done, T0 + 45 * MIN, 1), done)
  assert.equal(adjustTimer(done, T0 + 45 * MIN, -1), done)
})

test('timer conta o tempo e chega a 00:00 no fim', () => {
  const t = timer()
  assert.equal(t.durationMs, 45 * MIN)
  assert.equal(clock(remaining(t, T0), true), '45:00')
  assert.equal(clock(remaining(t, T0 + 12 * MIN + 46 * SEC + 300), true), '32:14')
  assert.equal(clock(elapsed(t, T0 + 12 * MIN + 46 * SEC + 300)), '12:46')
  assert.equal(isExpired(t, T0 + 45 * MIN - 1), false)
  assert.equal(isExpired(t, T0 + 45 * MIN), true)
  assert.equal(remaining(t, T0 + 2 * 60 * MIN), 0)
  assert.equal(elapsed(t, T0 + 2 * 60 * MIN), 45 * MIN) // não passa da duração
})

test('tempo pausado não conta', () => {
  let t = timer()
  t = pause(t, T0 + 10 * MIN)
  assert.equal(t.phase, 'paused')
  assert.equal(elapsed(t, T0 + 30 * MIN), 10 * MIN)
  assert.equal(clock(pausedFor(t, T0 + 13 * MIN + 20 * SEC)), '03:20')
  assert.equal(isExpired(t, T0 + 2 * 60 * MIN), false) // pausado não acaba
  t = resume(t, T0 + 30 * MIN)
  assert.equal(t.phase, 'running')
  assert.equal(pausedFor(t, T0 + 31 * MIN), 0)
  assert.equal(elapsed(t, T0 + 32 * MIN + 46 * SEC), 12 * MIN + 46 * SEC)
  assert.equal(isExpired(t, T0 + 65 * MIN - 1), false)
  assert.equal(isExpired(t, T0 + 65 * MIN), true)
  // Pausar ou continuar duas vezes não muda nada.
  assert.equal(resume(t, T0 + 40 * MIN), t)
  const p = pause(t, T0 + 40 * MIN)
  assert.equal(pause(p, T0 + 50 * MIN), p)
})

test('encerrar antes soma só os minutos inteiros (12:46 soma 12)', () => {
  const t = timer()
  const at = T0 + 12 * MIN + 46 * SEC
  assert.equal(wholeMinutes(t, at), 12)
  const done = finish(t, at)
  assert.equal(done.phase, 'finished')
  assert.equal(done.savedMinutes, 12)
  assert.equal(elapsed(done, at + 10 * MIN), 12 * MIN + 46 * SEC) // congelado
  assert.equal(finish(timer(), T0 + 2 * 60 * MIN).savedMinutes, 45) // fim do tempo grava a sessão inteira
})

test('legenda da sessão', () => {
  assert.equal(legend(timer()), 'Sessão · SWE · Item 2 de 8 do dia')
  assert.equal(legend(timer({ position: null })), 'Sessão · SWE · Adiantado')
  assert.equal(legend(pause(timer(), T0 + MIN)), 'Sessão pausada · SWE · Item 2 de 8 do dia')
  assert.equal(legend(finish(timer(), T0 + 50 * MIN)), 'Tempo esgotado · SWE · Item 2 de 8 do dia')
  assert.equal(legend(finish(timer(), T0 + 5 * MIN)), 'Sessão encerrada · SWE · Item 2 de 8 do dia')
  assert.equal(legend(timer({ section: '' })), 'Sessão · Item 2 de 8 do dia')
})

test('o que falta no item depois da sessão', () => {
  assert.equal(leftAfterText(timer()), 'faltam 2h15 no item')
  assert.equal(leftAfterText(timer({}, { left_min: 50 })), 'faltam 5min no item')
  assert.equal(leftAfterText(timer({}, { left_min: 45 })), 'esta sessão fecha o item')
  assert.equal(leftAfterText(timer({}, { left_min: 20, session_min: 20 })), 'esta sessão fecha o item')
  assert.equal(leftAfterText(timer({ leftBeforeMin: null })), '')
})

test('relógio mm:ss', () => {
  assert.equal(clock(0), '00:00')
  assert.equal(clock(1925000), '32:05')
  assert.equal(clock(999), '00:00')
  assert.equal(clock(999, true), '00:01')
  assert.equal(clock(45 * MIN), '45:00')
})

test('timer salvo sobrevive à recarga, dado inválido é ignorado', () => {
  const storage = memoryStorage()
  const t = pause(timer(), T0 + 3 * MIN)
  saveTimer(storage, t)
  assert.deepEqual(loadTimer(storage), t)
  saveTimer(storage, null)
  assert.equal(loadTimer(storage), null)

  const bad = (v) => loadTimer(memoryStorage({ [STORAGE_KEY]: v }))
  assert.equal(bad('{'), null)
  assert.equal(bad('null'), null)
  assert.equal(bad(JSON.stringify({ ...t, phase: 'other' })), null)
  assert.equal(bad(JSON.stringify({ ...t, durationMs: 0 })), null)
  assert.equal(bad(JSON.stringify({ ...t, day: '14/12/2026' })), null)
  assert.equal(bad(JSON.stringify({ ...t, startedAt: 'x' })), null)
  const noItem = { ...t }
  delete noItem.itemId
  assert.equal(bad(JSON.stringify(noItem)), null)

  assert.equal(bad(JSON.stringify({ ...t, itemId: '<img src=x>' })), null)
  assert.equal(bad(JSON.stringify({ ...t, phase: 'running', runningSince: null })), null)
  assert.equal(bad(JSON.stringify({ ...t, phase: '__proto__' })), null)
  const extra = loadTimer(memoryStorage({ [STORAGE_KEY]: JSON.stringify({ ...t, extra: 'x', saved: 'sim', position: { index: 9, total: 3 } }) }))
  assert.equal('extra' in extra, false)
  assert.equal(extra.saved, false)
  assert.equal(extra.position, null)
  saveTimer(storage, { ...t, itemId: 42 }) // inválido não é gravado
  assert.equal(loadTimer(storage), null)

  const broken = { getItem: () => { throw new Error('bloqueado') }, setItem: () => { throw new Error('cheio') }, removeItem: () => null }
  assert.equal(loadTimer(broken), null)
  assert.doesNotThrow(() => saveTimer(broken, t))
})

test('fim grava a sessão com o item e os minutos inteiros, uma vez só', async () => {
  const storage = memoryStorage()
  const t = timer()
  saveTimer(storage, t)
  const { calls, post } = recorder()
  const done = await finishAndSave(t, T0 + 12 * MIN + 46 * SEC, { storage, post })
  assert.deepEqual(calls, [{ day: '2026-12-14', minutes: 12, item_id: 'i1', note: '', started_at: '2026-12-14T13:00:00.000Z' }])
  assert.equal(done.saved, true)
  assert.equal(done.savedMinutes, 12)
  assert.deepEqual(loadTimer(storage), done)

  // A outra aba chega depois: não grava de novo.
  const again = await finishAndSave(t, T0 + 20 * MIN, { storage, post })
  assert.equal(calls.length, 1)
  assert.equal(again.savedMinutes, 12)
})

test('sessão de 0 min não é gravada', async () => {
  const storage = memoryStorage()
  const t = timer()
  saveTimer(storage, t)
  const { calls, post } = recorder()
  const done = await finishAndSave(t, T0 + 59 * SEC, { storage, post })
  assert.equal(calls.length, 0)
  assert.equal(done.savedMinutes, 0)
  assert.equal(done.saved, true)
})

test('sessão fechada em outra aba não é gravada aqui', async () => {
  const { calls, post } = recorder()
  const t = timer()
  const empty = memoryStorage()
  assert.equal(await finishAndSave(t, T0 + 20 * MIN, { storage: empty, post }), null)
  const other = memoryStorage()
  saveTimer(other, timer({ startedAt: T0 + 5 }))
  assert.equal(await finishAndSave(t, T0 + 20 * MIN, { storage: other, post }), null)
  assert.equal(calls.length, 0)
})

test('POST com erro deixa a sessão encerrada para tentar de novo com os mesmos minutos', async () => {
  const storage = memoryStorage()
  const t = timer()
  saveTimer(storage, t)
  const fail = async () => { throw new Error('offline') }
  await assert.rejects(finishAndSave(t, T0 + 12 * MIN + 46 * SEC, { storage, post: fail }), /offline/)
  const stored = loadTimer(storage)
  assert.equal(stored.phase, 'finished')
  assert.equal(stored.saved, false)

  const { calls, post } = recorder()
  const done = await finishAndSave(stored, T0 + 40 * MIN, { storage, post })
  assert.deepEqual(calls, [{ day: '2026-12-14', minutes: 12, item_id: 'i1', note: '', started_at: '2026-12-14T13:00:00.000Z' }])
  assert.equal(done.saved, true)
})

test('sem localStorage, grava com o timer da memória', async () => {
  const broken = { getItem: () => { throw new Error('x') }, setItem: () => { throw new Error('x') }, removeItem: () => null }
  const { calls, post } = recorder()
  const done = await finishAndSave(timer(), T0 + 50 * MIN, { storage: broken, post })
  assert.equal(calls[0].minutes, 45)
  assert.equal(done.saved, true)
})

test('gravação usa o Web Lock quando o navegador tem', async () => {
  const storage = memoryStorage()
  const t = timer()
  saveTimer(storage, t)
  const names = []
  const locks = { request: async (name, fn) => { names.push(name); return fn() } }
  const { calls, post } = recorder()
  await finishAndSave(t, T0 + 50 * MIN, { storage, post, locks })
  assert.deepEqual(names, [LOCK_NAME])
  assert.equal(calls.length, 1)
})

test('sem Web Lock, duas abas mandam a mesma chave e o servidor grava uma vez', async () => {
  // http fora do localhost: navigator.locks não existe e as duas abas podem gravar juntas.
  const storage = memoryStorage()
  const t = timer()
  saveTimer(storage, t)
  const saved = new Map()
  const calls = []
  const post = async (payload) => {
    calls.push(payload)
    await new Promise((resolve) => setTimeout(resolve, 5))
    if (!saved.has(payload.started_at)) saved.set(payload.started_at, { id: saved.size + 1, ...payload })
    return saved.get(payload.started_at)
  }
  const tabA = timer()
  const tabB = loadTimer(storage)
  const [a, b] = await Promise.all([
    finishAndSave(tabA, T0 + 30 * MIN, { storage, post }),
    finishAndSave(tabB, T0 + 30 * MIN + 2 * SEC, { storage, post }),
  ])
  assert.equal(calls.length, 2)
  assert.equal(calls[0].started_at, '2026-12-14T13:00:00.000Z')
  assert.equal(calls[1].started_at, calls[0].started_at)
  assert.equal(saved.size, 1)
  assert.equal(a.saved && b.saved, true)
})

test('estado da notificação do navegador', () => {
  const win = (permission, secure = true) => ({ isSecureContext: secure, Notification: { permission } })
  assert.equal(notificationState(win('granted')), 'granted')
  assert.equal(notificationState(win('denied')), 'denied')
  assert.equal(notificationState(win('default')), 'default')
  assert.equal(notificationState(win('granted', false)), 'unsupported') // http fora do localhost
  assert.equal(notificationState({ isSecureContext: true }), 'unsupported')
  assert.equal(notificationState(win('outro')), 'unsupported')
  assert.equal(notificationState(undefined), 'unsupported')
})

test('dia da sessão no fuso do roadmap (meia-noite de São Paulo)', () => {
  const tz = 'America/Sao_Paulo'
  assert.equal(zonedIso(Date.UTC(2026, 11, 15, 2, 30), tz), '2026-12-14') // 23:30 em São Paulo
  assert.equal(zonedIso(Date.UTC(2026, 11, 15, 3, 0), tz), '2026-12-15')
  assert.match(zonedIso(T0, 'Fuso/Invalido'), /^\d{4}-\d{2}-\d{2}$/)
})

test('posição do item na agenda de hoje', () => {
  const agenda = {
    today: '2026-12-14',
    days: [
      { date: '2026-12-14', items: [item({ id: 'a' }), item({ id: 'b' }), item({ id: 'c' })] },
      { date: '2026-12-15', items: [item({ id: 'd' })] },
    ],
  }
  assert.deepEqual(positionInToday(agenda, 'b'), { index: 2, total: 3 })
  assert.equal(positionInToday(agenda, 'd'), null) // adiantado
  assert.equal(positionInToday(null, 'a'), null)
})
