import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  addSection, addTopic, allMaterials, applyMaterialChanges, emptyContent, headerText, limits, linkError,
  linkText, materialChanges, materialError, moveSection, moveTopic, moveTopicTo, nameError, needsConfirm, nodeText,
  MATERIALS_CONFLICT, OPEN_SESSION_BLOCK, recoverFromFailure, removeDialog, removeMaterialCall, removeMaterialChange, removeSection, removeSectionText,
  removeTopic, removeTopicText, renameSection, renameTopic, SAVE_FAILED, SAVE_UNKNOWN, saveMaterialCall, sectionText,
  sectionsBody, topicsText, totals,
} from '../src/content.js'
import { api } from '../src/api.js'

// Dados de exemplo, fictícios.
const COURSE = { kind: 'course', title: 'Curso de exemplo', url: 'https://exemplo.invalid/curso' }
const BOOK = { kind: 'book', title: 'Livro de exemplo', url: '' }

function sample() {
  let c = emptyContent()
  c = addSection(c, 'Trilha 1', 's1')
  c = addSection(c, 'Trilha 2', 's2')
  c = addTopic(c, 's1', 'Tópico 1', 'n1')
  c = addTopic(c, 's1', 'Tópico 2', 'n2')
  c = addTopic(c, 's1', 'Tópico 3', 'n3')
  c = addTopic(c, 's2', 'Tópico 4', 'n4')
  return applyMaterialChanges(c, { s1: [COURSE], s2: [BOOK] })
}

const titles = (c, id) => c.sections.find((s) => s.id === id).nodes.map((n) => n.id)

test('totais e textos do bloco', () => {
  const c = sample()
  assert.deepEqual(totals(c), { sections: 2, nodes: 4, items: 4, hours: 4, materials: 2 })
  assert.equal(headerText(c), '2 trilhas · 4 tópicos · 4 h')
  assert.equal(headerText(emptyContent()), '0 trilhas · 0 tópicos · 0 h')
  assert.equal(sectionText(c.sections[0]), '3 tópicos · 3 h')
  assert.equal(sectionText({ nodes: [] }), 'Sem tópicos')
  assert.equal(nodeText({ items: 1, hours: 1 }), '1 item · 1 h')
  assert.equal(topicsText(1, 1), '1 tópico · 1 h')
})

test('tópico novo nasce com 1 item de 1 h, no fim da trilha, sem espaços nas pontas', () => {
  const c = addTopic(sample(), 's2', '  Novo  ', 'n9')
  assert.deepEqual(c.sections[1].nodes.at(-1), { id: 'n9', title: 'Novo', items: 1, hours: 1, with_progress: 0 })
})

test('renomear, remover e reordenar trilhas e tópicos', () => {
  let c = sample()
  c = renameSection(c, 's1', ' Trilha A ')
  assert.equal(c.sections[0].title, 'Trilha A')
  c = renameTopic(c, 'n2', 'Tópico B')
  assert.equal(c.sections[0].nodes[1].title, 'Tópico B')
  assert.deepEqual(moveSection(c, 's2', -1).sections.map((s) => s.id), ['s2', 's1'])
  assert.deepEqual(moveSection(c, 's1', -1).sections.map((s) => s.id), ['s1', 's2'])
  assert.deepEqual(titles(moveTopic(c, 's1', 'n1', 1), 's1'), ['n2', 'n1', 'n3'])
  assert.deepEqual(titles(moveTopic(c, 's1', 'n3', 1), 's1'), ['n1', 'n2', 'n3'])
  assert.deepEqual(titles(removeTopic(c, 'n2'), 's1'), ['n1', 'n3'])
  assert.deepEqual(removeSection(c, 's1').sections.map((s) => s.id), ['s2'])
})

test('mover tópico para outra trilha: entra no fim da trilha de destino', () => {
  const c = moveTopicTo(sample(), 'n1', 's2')
  assert.deepEqual(titles(c, 's1'), ['n2', 'n3'])
  assert.deepEqual(titles(c, 's2'), ['n4', 'n1'])
  assert.equal(moveTopicTo(sample(), 'nao-existe', 's2').sections[1].nodes.length, 1)
})

test('nome: 1 a 120 caracteres depois de tirar os espaços', () => {
  assert.equal(nameError('Trilha'), '')
  assert.equal(nameError('a'.repeat(120)), '')
  for (const bad of ['', '   ', 'a'.repeat(121), null]) assert.equal(nameError(bad), 'Dê um nome de 1 a 120 caracteres.')
})

test('link: opcional, só https, com site, sem espaço, até 2.000 caracteres', () => {
  assert.equal(linkError(''), '')
  assert.equal(linkError('https://exemplo.invalid/a'), '')
  assert.equal(linkError(`https://exemplo.invalid/${'a'.repeat(2000 - 24)}`), '')
  const bad = [
    'http://exemplo.invalid', 'javascript:alert(1)', 'https://', 'https:///sem-host', 'https://exemplo .invalid',
    `https://exemplo.invalid/${'a'.repeat(2000)}`, 'ftp://exemplo.invalid', 'exemplo.invalid', 'https://a\tb.invalid',
  ]
  for (const url of bad) assert.equal(linkError(url), 'Use um link que comece com https://', url)
  assert.equal(linkText('https://exemplo.invalid/curso'), 'exemplo.invalid/curso')
  assert.equal(linkText('https://exemplo.invalid/'), 'exemplo.invalid')
})

test('material: título de 1 a 200 e link válido', () => {
  assert.equal(materialError(COURSE), '')
  assert.equal(materialError({ ...COURSE, title: ' ' }), 'Dê um título de 1 a 200 caracteres.')
  assert.equal(materialError({ ...COURSE, title: 'a'.repeat(201) }), 'Dê um título de 1 a 200 caracteres.')
  assert.equal(materialError({ ...COURSE, url: 'http://exemplo.invalid' }), 'Use um link que comece com https://')
})

test('materiais: adicionar, editar no lugar, mover de trilha e remover', () => {
  const c = sample()
  const rows = allMaterials(c)
  assert.deepEqual(rows.map((r) => [r.sectionId, r.sectionTitle, r.dot, r.index]), [['s1', 'Trilha 1', 'dot-1', 0], ['s2', 'Trilha 2', 'dot-2', 0]])

  const added = materialChanges(c, { kind: 'other', title: ' Guia ', url: ' ', sectionId: 's1' }, null)
  assert.deepEqual(added, { s1: [COURSE, { kind: 'other', title: 'Guia', url: '' }] })

  const edited = materialChanges(c, { ...COURSE, title: 'Curso B', sectionId: 's1' }, { sectionId: 's1', index: 0 })
  assert.deepEqual(edited, { s1: [{ ...COURSE, title: 'Curso B' }] })

  // Mudar de trilha: entra na nova e sai da antiga, nas duas listas.
  const moved = materialChanges(c, { ...COURSE, sectionId: 's2' }, { sectionId: 's1', index: 0 })
  assert.deepEqual(moved, { s2: [BOOK, COURSE], s1: [] })
  assert.deepEqual(allMaterials(applyMaterialChanges(c, moved)).map((r) => [r.sectionId, r.title]), [['s2', BOOK.title], ['s2', COURSE.title]])

  assert.deepEqual(removeMaterialChange(c, 's2', 0), { s2: [] })
})

test('limites: motivo do controle desligado', () => {
  const c = sample()
  assert.deepEqual(limits(c, c.sections[0]), { section: '', topic: '', material: '' })
  let many = emptyContent()
  for (let i = 0; i < 50; i += 1) many = addSection(many, `T${i}`, `s${i}`)
  assert.equal(limits(many).section, 'Limite de 50 trilhas por roadmap.')
  for (let i = 0; i < 300; i += 1) many = addTopic(many, 's0', `N${i}`, `n${i}`)
  assert.equal(limits(many).topic, 'Limite de 300 tópicos por roadmap.')
  const heavy = { sections: [{ id: 'x', title: 'X', materials: Array(50).fill(BOOK), nodes: [{ id: 'y', title: 'Y', items: 3000, hours: 1, with_progress: 0 }] }] }
  assert.equal(limits(heavy).topic, 'Limite de 3.000 itens por roadmap.')
  assert.equal(limits(heavy, heavy.sections[0]).material, 'Limite de 50 materiais por trilha.')
})

test('textos das confirmações de remover', () => {
  assert.equal(removeTopicText({ items: 3, with_progress: 2 }),
    'Este tópico tem 3 itens, e 2 deles já têm progresso. Os itens saem da timeline. O que você já estudou continua contando no total e na sequência.')
  assert.equal(removeTopicText({ items: 1, with_progress: 0 }),
    'Este tópico tem 1 item. Nenhum item tem progresso. Os itens saem da timeline.')
  const section = { materials: [BOOK], nodes: [{ items: 3, with_progress: 2 }, { items: 2, with_progress: 0 }] }
  assert.equal(removeSectionText(section),
    'Saem junto 2 tópicos, 5 itens e 1 material. Dos 5 itens, 2 já têm progresso. O que você já estudou continua contando no total e na sequência.')
  // #58: sem material a parte some; com 2 ou mais, "e N materiais".
  assert.equal(removeSectionText({ materials: [], nodes: [{ items: 1, with_progress: 0 }] }),
    'Saem junto 1 tópico e 1 item. Nenhum item tem progresso.')
  assert.equal(removeSectionText({ materials: [BOOK, COURSE, BOOK], nodes: [{ items: 1, with_progress: 0 }] }),
    'Saem junto 1 tópico, 1 item e 3 materiais. Nenhum item tem progresso.')
})

test('#51: remover tópico ou trilha diz quanto tempo estudado sai do progresso', () => {
  assert.equal(removeTopicText({ items: 3, with_progress: 2, studied_min: 240 }),
    'Este tópico tem 3 itens, e 2 deles já têm progresso. Os itens saem da timeline. Você já estudou 4 h nos itens deste tópico. Esse tempo sai do progresso do roadmap. O que você já estudou continua contando no total e na sequência.')
  assert.match(removeTopicText({ items: 2, with_progress: 1, studied_min: 90 }), /Você já estudou 1h30 nos itens deste tópico\./)
  assert.doesNotMatch(removeTopicText({ items: 2, with_progress: 1, studied_min: 0 }), /Você já estudou/)
  const section = { materials: [], nodes: [{ items: 3, with_progress: 2, studied_min: 30 }, { items: 2, with_progress: 1, studied_min: 45 }] }
  assert.equal(removeSectionText(section),
    'Saem junto 2 tópicos e 5 itens. Dos 5 itens, 3 já têm progresso. Você já estudou 1h15 nos itens desta trilha. Esse tempo sai do progresso do roadmap. O que você já estudou continua contando no total e na sequência.')
})

test('diálogo de remover: aviso normal e, recusado pelo servidor, o motivo (#57)', () => {
  const node = { title: 'Tópico A1', items: 1, with_progress: 0 }
  const section = { title: 'Trilha A', materials: [], nodes: [node] }
  assert.deepEqual(removeDialog({ node, section }), {
    title: 'Remover "Tópico A1"?', text: 'Este tópico tem 1 item. Nenhum item tem progresso. Os itens saem da timeline.',
    note: 'Não dá para desfazer.', blocked: '', action: 'Remover tópico', cancel: 'Cancelar',
  })
  const blocked = removeDialog({ node, section, blocked: OPEN_SESSION_BLOCK })
  assert.equal(blocked.blocked, 'Este tópico tem uma sessão de estudo aberta. Termine a sessão para remover.')
  assert.equal(blocked.note, '')
  assert.deepEqual([blocked.cancel, blocked.action], ['Fechar', 'Tentar de novo'])
  assert.equal(removeDialog({ section }).action, 'Remover trilha')
})

test('confirmação só no Editar roadmap e só em trilha com conteúdo', () => {
  const c = sample()
  assert.equal(needsConfirm(c.sections[0], false), true)
  assert.equal(needsConfirm(c.sections[0], true), false)
  assert.equal(needsConfirm({ nodes: [], materials: [] }, false), false)
  assert.equal(needsConfirm({ nodes: [], materials: [BOOK] }, false), true)
})

test('corpo do "Gerar timeline": trilhas na ordem, tópicos por nome, link vazio quando não há', () => {
  assert.deepEqual(sectionsBody(sample()), [
    { title: 'Trilha 1', topics: ['Tópico 1', 'Tópico 2', 'Tópico 3'], materials: [COURSE] },
    { title: 'Trilha 2', topics: ['Tópico 4'], materials: [BOOK] },
  ])
  assert.deepEqual(sectionsBody(emptyContent()), [])
})

// ---------------------------------------------------------------- #54 e #55: gravação de materiais

// Um api falso que guarda as chamadas: a tela nunca faz duas gravações para mover um material.
function fakeApi() {
  const calls = []
  return {
    calls,
    saveMaterials: async (...args) => calls.push(['saveMaterials', ...args]),
    moveMaterial: async (payload) => calls.push(['moveMaterial', payload]),
  }
}

test('mudar a trilha de um material é uma chamada só, com as duas listas esperadas (#54)', async () => {
  const c = sample()
  const fake = fakeApi()
  await saveMaterialCall(fake, c, { ...COURSE, title: ' Curso B ', sectionId: 's2' }, { sectionId: 's1', index: 0 })
  assert.deepEqual(fake.calls, [['moveMaterial', {
    from_section_id: 's1', index: 0, to_section_id: 's2', material: { ...COURSE, title: 'Curso B' },
    from_expected: [COURSE], to_expected: [BOOK],
  }]])
})

test('salvar e remover na mesma trilha mandam a lista nova e a que a tela tinha (#55)', async () => {
  const c = sample()
  const fake = fakeApi()
  await saveMaterialCall(fake, c, { ...COURSE, title: 'Curso B', sectionId: 's1' }, { sectionId: 's1', index: 0 })
  await saveMaterialCall(fake, c, { ...BOOK, title: 'Livro B', sectionId: 's2' }, null)
  await removeMaterialCall(fake, c, 's2', 0)
  assert.deepEqual(fake.calls, [
    ['saveMaterials', 's1', [{ ...COURSE, title: 'Curso B' }], [COURSE]],
    ['saveMaterials', 's2', [BOOK, { ...BOOK, title: 'Livro B' }], [BOOK]],
    ['saveMaterials', 's2', [], [BOOK]],
  ])
})

test('409 dos materiais: mostra as trilhas do servidor e avisa do conflito, sem recarregar (#55)', async () => {
  const server = [{ id: 's1', title: 'Trilha 1', materials: [COURSE, BOOK], nodes: [] }]
  const err = Object.assign(new Error('409'), { status: 409, detail: { message: MATERIALS_CONFLICT, sections: server } })
  let reloads = 0
  const out = await recoverFromFailure(err, async () => { reloads += 1 })
  assert.deepEqual(out, { sections: server, message: MATERIALS_CONFLICT, retry: false })
  assert.equal(reloads, 0)
})

test('outro 409 (roadmap ativo mudou): a tela fica e mostra o texto do servidor', async () => {
  const err = Object.assign(new Error('409'), { status: 409, detail: 'O roadmap ativo mudou em outra aba.' })
  let reloads = 0
  const out = await recoverFromFailure(err, async () => { reloads += 1 })
  assert.deepEqual(out, { sections: null, message: 'O roadmap ativo mudou em outra aba.', retry: false })
  assert.equal(reloads, 0)
})

test('409 de sessão aberta: a lista volta como estava e o motivo vai para o diálogo (#57)', async () => {
  const message = 'Esta trilha tem um tópico com uma sessão de estudo aberta. Termine a sessão para remover.'
  const err = Object.assign(new Error('409'), { status: 409, detail: { message, reason: 'open_session' } })
  let reloads = 0
  const out = await recoverFromFailure(err, async () => { reloads += 1 })
  assert.deepEqual(out, { sections: null, message: '', blocked: message, retry: false })
  assert.equal(reloads, 0)
  const bare = Object.assign(new Error('409'), { status: 409, detail: { reason: 'open_session' } })
  assert.equal((await recoverFromFailure(bare, async () => {})).blocked, OPEN_SESSION_BLOCK)
})

test('falha qualquer: recarrega as trilhas do servidor e não diz "Nada foi alterado" (#54)', async () => {
  const server = [{ id: 's1', title: 'Trilha 1', materials: [COURSE], nodes: [] }]
  const before = { sections: server }
  const wanted = applyMaterialChanges(before, { s1: [COURSE, BOOK] })
  const out = await recoverFromFailure(new TypeError('Failed to fetch'), async () => ({ sections: server }), before, wanted)
  assert.deepEqual(out, { sections: server, state: 'unsaved', message: SAVE_FAILED, retry: true })
  assert.doesNotMatch(SAVE_FAILED, /Nada foi alterado/)
  const lost = await recoverFromFailure(Object.assign(new Error('500'), { status: 500 }), async () => {
    throw new Error('sem rede')
  })
  assert.deepEqual(lost, { sections: null, message: SAVE_UNKNOWN, retry: true })
})

test('api: o erro traz status e detail, e a gravação de materiais manda `expected`', async () => {
  const sent = []
  const original = globalThis.fetch
  globalThis.fetch = async (url, options) => {
    sent.push([url, options.method, JSON.parse(options.body)])
    return { ok: false, status: 409, json: async () => ({ detail: { message: 'conflito', sections: [] } }) }
  }
  try {
    await assert.rejects(api.saveMaterials('s1', [COURSE], []), (e) => e.status === 409 && e.detail.message === 'conflito')
    await assert.rejects(api.moveMaterial({ index: 0 }), (e) => e.status === 409)
  } finally {
    globalThis.fetch = original
  }
  assert.deepEqual(sent, [
    ['/api/sections/s1/materials', 'PUT', { materials: [COURSE], expected: [] }],
    ['/api/materials/move', 'PUT', { index: 0 }],
  ])
})
