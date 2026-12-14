// #61, #62 e #63: resposta perdida no "Editar roadmap". Um servidor de mentira guarda as trilhas e pode
// gravar e perder a resposta, falhar antes de gravar ou responder 503. Nomes e links fictícios.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  addSection, addTopic, applyMaterialChanges, CHANGED_ELSEWHERE, MATERIALS_CONFLICT, moveTopic, moveTopicTo,
  removeTopic, renameSection, runChange, SAVE_FAILED, SAVE_UNKNOWN, SAVED_NO_REPLY, savedState, setMaterials,
} from '../src/content.js'

const COURSE = { kind: 'course', title: 'Curso de exemplo', url: 'https://exemplo.invalid/curso' }
const BOOK = { kind: 'book', title: 'Livro de exemplo', url: '' }
const lostReply = () => new TypeError('Failed to fetch')
const clone = (x) => structuredClone(x)

function start() {
  let c = { sections: [] }
  c = addSection(c, 'Trilha 1', 's1')
  c = addSection(c, 'Trilha 2', 's2')
  c = addTopic(c, 's1', 'Tópico 1', 'n1')
  c = addTopic(c, 's2', 'Tópico 2', 'n2')
  return c
}

// `next`: o que acontece com a próxima gravação: 'ok', 'lose' (grava e a resposta se perde), 'fail'
// (não grava e a resposta se perde) ou '503' (tempo de espera do banco, nada gravado).
function fakeServer() {
  let seq = 0
  const srv = { db: start(), next: [], saves: 0, reloadFails: 0 }
  srv.sections = async () => {
    if (srv.reloadFails > 0) {
      srv.reloadFails -= 1
      throw lostReply()
    }
    return clone(srv.db)
  }
  const write = (fn) => async (...args) => {
    const mode = srv.next.shift() || 'ok'
    if (mode === 'fail') throw lostReply()
    if (mode === '503') throw Object.assign(new Error('503'), { status: 503, detail: 'O banco está ocupado.' })
    fn(...args)
    srv.saves += 1
    if (mode === 'lose') throw lostReply()
    return clone(srv.db)
  }
  srv.addSection = write((title) => {
    seq += 1
    srv.db = addSection(srv.db, title, `s-srv-${seq}`)
  })
  srv.addNode = write((sid, title) => {
    seq += 1
    srv.db = addTopic(srv.db, sid, title, `n-srv-${seq}`)
  })
  srv.renameSection = write((id, title) => { srv.db = renameSection(srv.db, id, title) })
  srv.deleteNode = write((id) => { srv.db = removeTopic(srv.db, id) })
  srv.orderNodes = write((sid, ids) => {
    srv.db = { sections: srv.db.sections.map((s) => (s.id === sid ? { ...s, nodes: ids.map((i) => s.nodes.find((n) => n.id === i)) } : s)) }
  })
  // Como o backend: mover para outra trilha guarda o lugar na ordem de estudo (aqui, o começo da trilha).
  srv.editNode = write((id, { section_id: to }) => {
    const node = srv.db.sections.flatMap((s) => s.nodes).find((n) => n.id === id)
    const out = removeTopic(srv.db, id)
    srv.db = { sections: out.sections.map((s) => (s.id === to ? { ...s, nodes: [node, ...s.nodes] } : s)) }
  })
  // Como o backend: confere a lista que a tela tinha (409 com as trilhas atuais) e devolve url null.
  srv.saveMaterials = write((sid, materials, expected) => {
    const norm = (list) => JSON.stringify(list.map((m) => ({ ...m, url: m.url || null })))
    if (norm(srv.db.sections.find((s) => s.id === sid).materials) !== norm(expected)) {
      throw Object.assign(new Error('409'), { status: 409, detail: { message: MATERIALS_CONFLICT, sections: clone(srv.db.sections) } })
    }
    srv.db = setMaterials(srv.db, sid, materials.map((m) => ({ ...m, url: m.url || null })))
  })
  return srv
}

// O mesmo caminho do RoadmapForm: a tela muda na hora e fica com o que runChange devolve. O "Tentar
// de novo" repete com a tela de antes da mudança e verify true.
async function change(srv, screen, local, remote, verify = false) {
  const out = await runChange({ before: screen, wanted: local(screen), remote, reload: srv.sections, verify })
  return { out, screen: out.sections ? { sections: out.sections } : screen }
}

const titles = (screen) => screen.sections.map((s) => s.title)
const topics = (screen, sid) => screen.sections.find((s) => s.id === sid).nodes.map((n) => n.title)

// ---------------------------------------------------------------- #61: criar sem duplicar

test('#61 trilha: gravou e a resposta se perdeu: mostra uma trilha, sem "Tentar de novo"', async () => {
  const srv = fakeServer()
  srv.next = ['lose']
  const { out, screen } = await change(srv, srv.db, (c) => addSection(c, 'Trilha de exemplo'), () => srv.addSection('Trilha de exemplo'))
  assert.equal(out.state, 'saved')
  assert.equal(out.message, SAVED_NO_REPLY)
  assert.equal(out.retry, false)
  assert.deepEqual(titles(screen), ['Trilha 1', 'Trilha 2', 'Trilha de exemplo'])
  assert.equal(srv.saves, 1)
})

test('#61 trilha: não gravou: "Tentar de novo" cria uma vez só', async () => {
  const srv = fakeServer()
  const before = clone(srv.db)
  const local = (c) => addSection(c, 'Trilha de exemplo')
  const remote = () => srv.addSection('Trilha de exemplo')
  srv.next = ['fail']
  const first = await change(srv, before, local, remote)
  assert.deepEqual([first.out.state, first.out.message, first.out.retry], ['unsaved', SAVE_FAILED, true])
  assert.deepEqual(titles(first.screen), ['Trilha 1', 'Trilha 2'])
  const again = await change(srv, before, local, remote, true)
  assert.deepEqual([again.out.state, again.out.message], ['saved', ''])
  assert.deepEqual(titles(again.screen), ['Trilha 1', 'Trilha 2', 'Trilha de exemplo'])
  assert.equal(srv.saves, 1)
})

test('#61 trilha: a gravação chegou depois da recarga: "Tentar de novo" confere e não cria de novo', async () => {
  const srv = fakeServer()
  const before = clone(srv.db)
  const local = (c) => addSection(c, 'Trilha de exemplo')
  const remote = () => srv.addSection('Trilha de exemplo')
  srv.next = ['fail']
  const first = await change(srv, before, local, remote)
  assert.equal(first.out.retry, true)
  srv.db = addSection(srv.db, 'Trilha de exemplo', 's-atrasada') // o pedido perdido terminou agora
  const again = await change(srv, before, local, remote, true)
  assert.deepEqual([again.out.state, again.out.message, again.out.retry], ['saved', SAVED_NO_REPLY, false])
  assert.deepEqual(titles(again.screen), ['Trilha 1', 'Trilha 2', 'Trilha de exemplo'])
  assert.equal(srv.saves, 0)
})

test('#61 trilha: nem a recarga deu certo: "Tentar de novo" confere antes e não duplica', async () => {
  const srv = fakeServer()
  const before = clone(srv.db)
  const local = (c) => addSection(c, 'Trilha de exemplo')
  const remote = () => srv.addSection('Trilha de exemplo')
  srv.next = ['lose']
  srv.reloadFails = 1
  const first = await change(srv, before, local, remote)
  assert.deepEqual([first.out.sections, first.out.message, first.out.retry], [null, SAVE_UNKNOWN, true])
  const again = await change(srv, before, local, remote, true)
  assert.equal(again.out.state, 'saved')
  assert.deepEqual(titles(again.screen), ['Trilha 1', 'Trilha 2', 'Trilha de exemplo'])
  assert.equal(srv.saves, 1)
})

test('#61 tópico: gravou e perdeu a resposta, e não gravou e tentou de novo: sempre um tópico', async () => {
  const srv = fakeServer()
  const local = (c) => addTopic(c, 's1', 'Tópico de exemplo')
  const remote = () => srv.addNode('s1', 'Tópico de exemplo')
  srv.next = ['lose']
  const lost = await change(srv, clone(srv.db), local, remote)
  assert.deepEqual([lost.out.state, lost.out.message, lost.out.retry], ['saved', SAVED_NO_REPLY, false])
  assert.deepEqual(topics(lost.screen, 's1'), ['Tópico 1', 'Tópico de exemplo'])

  const srv2 = fakeServer()
  const before = clone(srv2.db)
  const remote2 = () => srv2.addNode('s1', 'Tópico de exemplo')
  srv2.next = ['fail']
  const first = await change(srv2, before, local, remote2)
  assert.deepEqual([first.out.state, first.out.retry], ['unsaved', true])
  const again = await change(srv2, before, local, remote2, true)
  assert.deepEqual(topics(again.screen, 's1'), ['Tópico 1', 'Tópico de exemplo'])
  assert.equal(srv2.saves, 1)
})

// ---------------------------------------------------------------- #62: avisos certos

test('#62 material: gravou e a resposta se perdeu: diz que está salvo e não oferece "Tentar de novo"', async () => {
  const srv = fakeServer()
  const before = clone(srv.db)
  const changes = { s1: [COURSE] }
  srv.next = ['lose']
  const { out, screen } = await change(srv, before, (c) => applyMaterialChanges(c, changes), () => srv.saveMaterials('s1', [COURSE], []))
  assert.deepEqual([out.state, out.message, out.retry], ['saved', SAVED_NO_REPLY, false])
  assert.doesNotMatch(out.message, /Não deu para salvar|outra aba/)
  assert.deepEqual(screen.sections[0].materials, [COURSE])
})

test('#62 material: não gravou: aviso de falha e "Tentar de novo" grava sem falar de outra aba', async () => {
  const srv = fakeServer()
  const before = clone(srv.db)
  const local = (c) => applyMaterialChanges(c, { s2: [BOOK] })
  const remote = () => srv.saveMaterials('s2', [BOOK], [])
  srv.next = ['fail']
  const first = await change(srv, before, local, remote)
  assert.deepEqual([first.out.state, first.out.message, first.out.retry], ['unsaved', SAVE_FAILED, true])
  const again = await change(srv, before, local, remote, true)
  assert.deepEqual([again.out.state, again.out.message], ['saved', ''])
  assert.deepEqual(again.screen.sections[1].materials, [{ ...BOOK, url: null }])
  assert.equal(srv.saves, 1)
})

test('#62 conflito real: outra aba gravou antes: só então aparece "mudaram em outra aba"', async () => {
  const srv = fakeServer()
  const before = clone(srv.db)
  srv.db = setMaterials(srv.db, 's1', [BOOK]) // a outra aba
  const { out, screen } = await change(srv, before, (c) => applyMaterialChanges(c, { s1: [COURSE] }), () => srv.saveMaterials('s1', [COURSE], []))
  assert.deepEqual([out.message, out.retry], [MATERIALS_CONFLICT, false])
  assert.deepEqual(screen.sections[0].materials, [BOOK])
})

test('#62 outra aba mudou a lista e a resposta se perdeu: avisa sem "Tentar de novo"', async () => {
  const srv = fakeServer()
  const before = clone(srv.db)
  srv.db = renameSection(srv.db, 's2', 'Trilha renomeada em outra aba')
  srv.next = ['lose']
  const { out } = await change(srv, before, (c) => addSection(c, 'Trilha de exemplo'), () => srv.addSection('Trilha de exemplo'))
  assert.deepEqual([out.state, out.message, out.retry], ['changed', CHANGED_ELSEWHERE, false])
})

// ---------------------------------------------------------------- renomear, remover e mover

test('renomear, remover e mover: sucesso sem aviso; sem gravar, "Tentar de novo" como antes', async () => {
  const cases = [
    [(c) => renameSection(c, 's1', 'Trilha nova'), (srv) => srv.renameSection('s1', 'Trilha nova')],
    [(c) => removeTopic(c, 'n1'), (srv) => srv.deleteNode('n1')],
    [(c) => moveTopicTo(c, 'n1', 's2'), (srv) => srv.editNode('n1', { section_id: 's2' })],
  ]
  for (const [local, call] of cases) {
    const ok = fakeServer()
    const done = await change(ok, clone(ok.db), local, () => call(ok))
    assert.deepEqual([done.out.state, done.out.message, done.out.retry], ['saved', '', false])

    const srv = fakeServer()
    const before = clone(srv.db)
    srv.next = ['fail']
    const first = await change(srv, before, local, () => call(srv))
    assert.deepEqual([first.out.state, first.out.message, first.out.retry], ['unsaved', SAVE_FAILED, true])
    const again = await change(srv, before, local, () => call(srv), true)
    assert.equal(again.out.state, 'saved')
    assert.equal(srv.saves, 1)

    const lost = fakeServer()
    lost.next = ['lose']
    const saved = await change(lost, clone(lost.db), local, () => call(lost))
    assert.deepEqual([saved.out.state, saved.out.message, saved.out.retry], ['saved', SAVED_NO_REPLY, false])
  }
})

test('mover dentro da trilha: a ordem separa o que gravou do que não gravou', () => {
  let before = start()
  before = addTopic(before, 's1', 'Tópico 3', 'n3')
  const wanted = moveTopic(before, 's1', 'n3', -1)
  assert.equal(savedState(wanted.sections, before, wanted), 'saved')
  assert.equal(savedState(before.sections, before, wanted), 'unsaved')
})

// ---------------------------------------------------------------- #63: tempo de espera do banco

test('#63 503 do banco ocupado: aviso de falha, lista do servidor e "Tentar de novo" grava uma vez', async () => {
  const srv = fakeServer()
  const before = clone(srv.db)
  const local = (c) => addSection(c, 'Trilha de exemplo')
  const remote = () => srv.addSection('Trilha de exemplo')
  srv.next = ['503']
  const first = await change(srv, before, local, remote)
  assert.deepEqual([first.out.state, first.out.message, first.out.retry], ['unsaved', SAVE_FAILED, true])
  assert.deepEqual(first.screen, before)
  const again = await change(srv, before, local, remote, true)
  assert.deepEqual(titles(again.screen), ['Trilha 1', 'Trilha 2', 'Trilha de exemplo'])
  assert.equal(srv.saves, 1)
})
