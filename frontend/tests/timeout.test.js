// Tempo esgotado da sessão (MOL-88, Paper "Sessão: tempo esgotado"). Datas e itens de exemplo.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  EXTENSION_MIN, clock, createTimer, doneText, elapsed, extend, finish, finishAndSave, goalLeftText, isExpired,
  leftAfterText, legend, loadTimer, markDoneText, markItemDone, onOpen, pause, remaining, resume, saveTimer,
} from '../src/timer.js'
import { closeNotice, notify } from '../src/alarm.js'

const MIN = 60000
const SEC = 1000
const T0 = Date.UTC(2031, 2, 10, 13, 0) // data fictícia

function item(over = {}) {
  return {
    id: 'i1', title: 'Item A', node_id: 'n1', section_id: 'swe', status: 'in_progress',
    estimate_min: 240, minutes: 90, studied_min: 0, left_min: 240, session_min: 45, ...over,
  }
}

function timer(itemOver = {}) {
  return createTimer({
    item: item(itemOver), minutes: 45, day: '2031-03-10', section: 'SWE', position: { index: 2, total: 3 },
  }, T0)
}

function memoryStorage() {
  const data = new Map()
  return {
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => data.set(k, String(v)),
    removeItem: (k) => data.delete(k),
  }
}

// Servidor de mentira com o índice único de sessions.started_at.
function server() {
  const rows = new Map()
  const calls = []
  const post = async (payload) => {
    calls.push(payload)
    if (!rows.has(payload.started_at)) rows.set(payload.started_at, { id: rows.size + 1, ...payload })
    return rows.get(payload.started_at)
  }
  return { rows, calls, post }
}

/** Sessão de 45 min que acabou no tempo e já foi gravada. */
async function finished(storage, srv, itemOver = {}) {
  const t = timer(itemOver)
  saveTimer(storage, t)
  return finishAndSave(t, T0 + 45 * MIN, { storage, post: srv.post })
}

test('tempo esgotado: 00:00, barra cheia e "Alarme tocando · x min concluídos"', async () => {
  const t = await finished(memoryStorage(), server())
  assert.equal(clock(remaining(t, T0 + 50 * MIN), true), '00:00')
  assert.equal(elapsed(t, T0 + 50 * MIN) / t.durationMs, 1) // barra cheia
  assert.equal(legend(t), 'Tempo esgotado · SWE · Item 2 de 3 do dia')
  assert.equal(doneText(t, true), 'Alarme tocando · 45 min concluídos')
  assert.equal(doneText(t, false), '45 min concluídos') // depois de "Parar alarme"
  assert.equal(leftAfterText(t), 'Item de 4h · faltam 3h15 no item')
})

test('a sessão termina no fim do tempo (45 min, ou o que falta no item) e grava esses minutos', async () => {
  const srv = server()
  const t = await finished(memoryStorage(), srv)
  assert.equal(t.savedMinutes, 45)
  const short = await finished(memoryStorage(), srv, { left_min: 20, session_min: 20, estimate_min: 60 })
  assert.equal(short.durationMs, 20 * MIN)
  assert.equal(short.savedMinutes, 20)
  assert.deepEqual(srv.calls.map((c) => c.minutes), [45, 20])
  assert.equal(leftAfterText(short), 'Item de 1h · o tempo do item acabou')
})

test('rodapé do tempo esgotado: "Faltam 270 min para fechar a meta do dia"', () => {
  assert.equal(goalLeftText({ goal_min: 360, studied_min: 90 }), 'Faltam 270 min para fechar a meta do dia')
  assert.equal(goalLeftText({ goal_min: 360, studied_min: 360 }), 'Meta do dia fechada')
  assert.equal(goalLeftText({ goal_min: 180, studied_min: 200 }), 'Meta do dia fechada')
  assert.equal(goalLeftText({ goal_min: null, studied_min: 30 }), '') // dia sem meta
  assert.equal(goalLeftText(null), '')
})

test('"Marcar como feito" explica que conclui o item inteiro, mesmo com horas sobrando', async () => {
  const t = await finished(memoryStorage(), server())
  assert.equal(markDoneText(t),
    'conclui o item inteiro, mesmo com 3h15 sobrando. Sem marcar, a próxima sessão deste item começa no card Estudo de hoje.')
  const last = await finished(memoryStorage(), server(), { left_min: 45, estimate_min: 120 })
  assert.equal(markDoneText(last), 'conclui o item. Sem marcar, ele fica no card Estudo de hoje para você marcar depois.')
})

test('"Marcar como feito" conclui o item com done, só depois de a sessão estar gravada', async () => {
  const calls = []
  const setStatus = async (id, status) => {
    calls.push([id, status])
    return { id, status }
  }
  const t = await finished(memoryStorage(), server())
  assert.deepEqual(await markItemDone(t, setStatus), { id: 'i1', status: 'done' })
  assert.deepEqual(calls, [['i1', 'done']])
  await assert.rejects(markItemDone(finish(timer(), T0 + 45 * MIN), setStatus), /não foi salva/)
  await assert.rejects(markItemDone(timer(), setStatus), /não foi salva/)
  assert.equal(calls.length, 1)
})

test('o alarme não toca de novo depois de recarregar', async () => {
  const storage = memoryStorage()
  const t = await finished(storage, server())
  const reloaded = loadTimer(storage)
  assert.deepEqual(reloaded, t)
  assert.deepEqual(onOpen(reloaded, T0 + 46 * MIN), { save: false, alarm: false })
  // Acabou com a página fechada, ou o POST não terminou: grava em silêncio.
  assert.deepEqual(onOpen(timer(), T0 + 50 * MIN), { save: true, alarm: false })
  assert.deepEqual(onOpen(finish(timer(), T0 + 45 * MIN), T0 + 46 * MIN), { save: true, alarm: false })
  // Ainda rodando: nada a fazer ao abrir; o alarme toca só quando o tempo acabar com a página aberta.
  assert.deepEqual(onOpen(timer(), T0 + 10 * MIN), { save: false, alarm: false })
  assert.deepEqual(onOpen(pause(timer(), T0 + 10 * MIN), T0 + 90 * MIN), { save: false, alarm: false })
})

test('"+10 min" abre uma extensão de 10 min no mesmo item, com início próprio', async () => {
  const t = await finished(memoryStorage(), server())
  const at = T0 + 47 * MIN
  const ext = extend(t, at)
  assert.equal(EXTENSION_MIN, 10)
  assert.equal(ext.itemId, t.itemId)
  assert.equal(ext.title, t.title)
  assert.equal(ext.durationMs, 10 * MIN)
  assert.equal(ext.startedAt, at)
  assert.notEqual(ext.startedAt, t.startedAt)
  assert.equal(ext.phase, 'running')
  assert.equal(ext.saved, false)
  assert.equal(ext.extension, true)
  assert.equal(ext.leftBeforeMin, 195)
  assert.equal(clock(remaining(ext, at), true), '10:00')
  assert.equal(legend(ext), 'Mais 10 min · SWE · Item 2 de 3 do dia')
  assert.equal(legend(pause(ext, at + MIN)), 'Mais 10 min, pausado · SWE · Item 2 de 3 do dia')
  assert.equal(leftAfterText(ext), 'faltam 3h05 no item')
  assert.equal(extend(t, at, '2031-03-11').day, '2031-03-11') // começou depois da meia-noite: vai para o dia novo
  // Sem a sessão gravada (fim com erro) ou com o timer rodando, não estende.
  assert.equal(extend(finish(timer(), T0 + 45 * MIN), at), null)
  assert.equal(extend(timer(), at), null)
})

test('a extensão conta quando acaba, uma vez só, também com duas abas e recarga', async () => {
  const storage = memoryStorage()
  const srv = server()
  const t = await finished(storage, srv)
  const ext = extend(t, T0 + 47 * MIN)
  saveTimer(storage, ext)
  assert.equal(isExpired(ext, T0 + 57 * MIN), true)
  const reloaded = loadTimer(storage) // a outra aba (ou a recarga) lê a extensão do localStorage
  assert.deepEqual(reloaded, ext)
  const [a, b] = await Promise.all([
    finishAndSave(ext, T0 + 57 * MIN, { storage, post: srv.post }),
    finishAndSave(reloaded, T0 + 57 * MIN + SEC, { storage, post: srv.post }),
  ])
  assert.equal(a.savedMinutes, 10)
  assert.equal(b.savedMinutes, 10)
  assert.equal(srv.rows.size, 2) // a sessão de 45 e a extensão de 10
  assert.deepEqual([...srv.rows.values()].map((r) => r.minutes), [45, 10])
  assert.equal(srv.calls.at(-1).started_at, new Date(T0 + 47 * MIN).toISOString())
  // Reenvio depois da recarga: mesma chave, nada novo.
  await finishAndSave(loadTimer(storage), T0 + 60 * MIN, { storage, post: srv.post })
  assert.equal(srv.rows.size, 2)
  assert.deepEqual(onOpen(loadTimer(storage), T0 + 60 * MIN), { save: false, alarm: false })
  assert.equal(doneText(loadTimer(storage), false), '10 min concluídos')
})

test('a extensão conta quando é encerrada, sem o tempo pausado, e 0 min não grava', async () => {
  const storage = memoryStorage()
  const srv = server()
  const t = await finished(storage, srv)
  let ext = extend(t, T0 + 47 * MIN)
  ext = pause(ext, T0 + 49 * MIN) // 2 min rodando
  ext = resume(ext, T0 + 59 * MIN) // 10 min pausado não conta
  saveTimer(storage, ext)
  const early = await finishAndSave(ext, T0 + 62 * MIN + 30 * SEC, { storage, post: srv.post })
  assert.equal(early.savedMinutes, 5)
  assert.deepEqual([...srv.rows.values()].map((r) => r.minutes), [45, 5])

  const zero = extend(early, T0 + 63 * MIN)
  saveTimer(storage, zero)
  const none = await finishAndSave(zero, T0 + 63 * MIN + 40 * SEC, { storage, post: srv.post })
  assert.equal(none.savedMinutes, 0)
  assert.equal(none.saved, true)
  assert.equal(srv.rows.size, 2)
})

test('a extensão de outra aba ganha: esta aba não grava a sua', async () => {
  const storage = memoryStorage()
  const srv = server()
  const t = await finished(storage, srv)
  const mine = extend(t, T0 + 47 * MIN)
  const other = extend(t, T0 + 47 * MIN + 300)
  saveTimer(storage, other)
  assert.equal(await finishAndSave(mine, T0 + 57 * MIN, { storage, post: srv.post }), null)
  assert.equal(srv.rows.size, 1)
})

test('notificação com a aba em segundo plano: só com permissão, fica até o clique', () => {
  const saved = globalThis.Notification
  const made = []
  class FakeNotification {
    static permission = 'granted'
    constructor(title, opts) {
      this.title = title
      this.opts = opts
      this.closed = false
      made.push(this)
    }

    close() {
      this.closed = true
    }
  }
  try {
    globalThis.Notification = FakeNotification
    const n = notify('Tempo esgotado', 'Item A · 45 min concluídos')
    assert.equal(made.length, 1)
    assert.equal(n.title, 'Tempo esgotado')
    assert.deepEqual(n.opts, { body: 'Item A · 45 min concluídos', tag: 'omr-session', renotify: true, requireInteraction: true })
    closeNotice(n) // "Parar alarme" fecha a notificação
    assert.equal(n.closed, true)

    FakeNotification.permission = 'denied'
    assert.equal(notify('Tempo esgotado', 'x'), null)
    FakeNotification.permission = 'default'
    assert.equal(notify('Tempo esgotado', 'x'), null)
    assert.equal(made.length, 1)

    globalThis.Notification = class { static permission = 'granted'; constructor() { throw new TypeError('só service worker') } }
    assert.equal(notify('Tempo esgotado', 'x'), null)
    assert.doesNotThrow(() => closeNotice(null))
    assert.doesNotThrow(() => closeNotice({ close: () => { throw new Error('já fechada') } }))
  } finally {
    globalThis.Notification = saved
  }
})
