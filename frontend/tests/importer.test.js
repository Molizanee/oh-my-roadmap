import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  APPLY_UNKNOWN, BAD_TYPE, BODY_TOO_BIG, FILE_MAX, NEW_TRACK, NOT_UTF8, TOO_BIG, activeTopics, applyFailure,
  countText, decode, fileError, finishText, ignoredText, importBody, initialSelection, join, kindOf, newContent,
  newText, outText, parsedText, pasteError, planRows, previewText, renameSection, renameTopic, requestError,
  selectionText, selectionTotals, setTarget, suggestionFor, suggestionText, targetFromValue, targetValue,
  toggleInclude, toggleKnown, toggleOpen, toggleSectionKnown, undoJoin,
} from '../src/importer.js'
import { sectionsBody } from '../src/content.js'

// Conteúdo inventado: nada vem do roadmap.sh.
const LINK = 'https://exemplo.invalid/t1'
const PARSED = {
  title: 'Roadmap de exemplo',
  sections: [
    { key: 's1', title: 'Seção A', topics: [
      { key: 's1-t1', title: 'Tópico 1', hours: 1, url: LINK, known: false, depth: 0 },
      { key: 's1-t2', title: 'Tópico 2', hours: 1, url: null, known: true, depth: 0 },
    ] },
    { key: 's2', title: 'Seção B', topics: [
      { key: 's2-t1', title: 'Tópico 3', hours: 2.5, url: null, known: false, depth: 0 },
    ] },
  ],
  warnings: [],
  ignored_lines: 0,
}
const TRACKS = [{ id: 'trilha-1', title: 'Trilha 1' }]
const NODE = { type: 'node', id: 'no-1', title: 'Tópico X', track: 'Trilha 1' }

test('kindOf vem da extensão, sem diferença de caixa', () => {
  assert.equal(kindOf('notas.md'), 'md')
  assert.equal(kindOf('NOTAS.Markdown'), 'md')
  assert.equal(kindOf('lista.txt'), 'text')
  assert.equal(kindOf('dados.json'), 'json')
  assert.equal(kindOf('foto.png'), '')
  assert.equal(kindOf('semextensao'), '')
  assert.equal(kindOf(''), '')
})

test('fileError confere tipo e tamanho antes de ler', () => {
  assert.equal(fileError({ name: 'a.md', size: FILE_MAX }), '')
  assert.equal(fileError({ name: 'a.md', size: FILE_MAX + 1 }), TOO_BIG)
  assert.equal(fileError({ name: 'a.pdf', size: 10 }), BAD_TYPE)
})

test('decode recusa bytes que não são UTF-8 e tira o BOM', () => {
  assert.deepEqual(decode(new Uint8Array([0xef, 0xbb, 0xbf, 0x41])), { text: 'A', error: '' })
  assert.deepEqual(decode(new Uint8Array([0x41, 0xff, 0x42])), { text: '', error: NOT_UTF8 })
})

test('pasteError conta bytes, não caracteres', () => {
  assert.equal(pasteError('a'.repeat(FILE_MAX)), '')
  assert.equal(pasteError('é'.repeat(FILE_MAX / 2 + 1)), TOO_BIG)
  assert.equal(pasteError(''), '')
})

test('requestError: 413, detalhe em texto, lista de erros e falha sem detalhe', () => {
  assert.equal(requestError({ status: 413, detail: 'x' }), BODY_TOO_BIG)
  assert.equal(requestError({ status: 422, detail: 'Não achei tópicos.' }), 'Não achei tópicos.')
  assert.equal(requestError({ status: 422, detail: [{ msg: 'x' }] }), 'Algum campo tem um valor inválido')
  assert.equal(requestError(new Error('Falhou')), 'Falhou')
  assert.equal(requestError(null), 'Não deu para importar. Tente de novo.')
})

test('applyFailure: 4xx deixa tentar de novo; sem resposta ou 5xx não oferece repetir', () => {
  assert.deepEqual(applyFailure({ status: 409, detail: 'O roadmap ativo mudou.' }),
    { message: 'O roadmap ativo mudou.', retry: true })
  assert.deepEqual(applyFailure({ status: 422, detail: [{ msg: 'x' }] }),
    { message: 'Algum campo tem um valor inválido', retry: true })
  assert.equal(applyFailure({ status: 413 }).retry, true)
  for (const e of [new TypeError('Failed to fetch'), { status: 500 }, { status: 502 }, { status: 503, detail: 'x' },
    null, undefined]) {
    assert.deepEqual(applyFailure(e), { message: APPLY_UNKNOWN, retry: false })
  }
})

test('parsedText e ignoredText', () => {
  assert.equal(parsedText(PARSED), 'Roadmap de exemplo lido: 2 seções, 3 tópicos.')
  assert.equal(parsedText({ ...PARSED, title: null, sections: [PARSED.sections[1]] }), 'Lido: 1 seção, 1 tópico.')
  assert.equal(ignoredText(0), '')
  assert.equal(ignoredText(1), '1 linha ignorada: texto sem # nem marcador de lista.')
  assert.equal(ignoredText(3), '3 linhas ignoradas: texto sem # nem marcador de lista.')
})

test('initialSelection: tudo marcado, trilha nova, link vazio quando não tem', () => {
  const sel = initialSelection(PARSED)
  assert.equal(sel.length, 2)
  assert.deepEqual(sel[0].target, NEW_TRACK)
  assert.equal(sel[0].include, true)
  assert.equal(sel[0].topics[0].url, LINK)
  assert.equal(sel[0].topics[1].url, '')
  assert.equal(sel[0].topics[1].known, true)
})

test('marcar, abrir, "Já sei" e renomear não mudam a seleção original', () => {
  const sel = initialSelection(PARSED)
  assert.equal(toggleInclude(sel, 's1')[0].include, false)
  assert.equal(toggleOpen(sel, 's1')[0].open, true)
  assert.equal(toggleKnown(sel, 's1', 's1-t1')[0].topics[0].known, true)
  assert.equal(sel[0].include, true)
  assert.equal(sel[0].topics[0].known, false)
  const all = toggleSectionKnown(sel, 's1')
  assert.deepEqual(all[0].topics.map((t) => t.known), [true, true])
  assert.deepEqual(toggleSectionKnown(all, 's1')[0].topics.map((t) => t.known), [false, false])
  assert.equal(renameSection(sel, 's2', '  Seção C  ')[1].title, 'Seção C')
  assert.equal(renameTopic(sel, 's2', 's2-t1', ' Tópico 9 ')[1].topics[0].title, 'Tópico 9')
})

test('destino: select, "Juntar" e "Desfazer"', () => {
  assert.equal(targetValue(NEW_TRACK), 'new_section')
  assert.equal(targetValue({ type: 'section', id: 'trilha-1' }), 'section:trilha-1')
  assert.deepEqual(targetFromValue('section:trilha-1'), { type: 'section', id: 'trilha-1' })
  assert.deepEqual(targetFromValue('new_section'), NEW_TRACK)
  let sel = setTarget(initialSelection(PARSED), 's1', { type: 'section', id: 'trilha-1' })
  sel = join(sel, 's1', NODE)
  assert.deepEqual(sel[0].target, NODE)
  sel = undoJoin(sel, 's1')
  assert.deepEqual(sel[0].target, { type: 'section', id: 'trilha-1' })
  assert.equal(sel[0].prev, null)
  assert.deepEqual(undoJoin(initialSelection(PARSED), 's1')[0].target, NEW_TRACK)
})

test('contagem e totais da seleção', () => {
  const sel = toggleInclude(initialSelection(PARSED), 's2')
  assert.deepEqual(activeTopics(sel[0]).map((t) => t.key), ['s1-t1'])
  assert.deepEqual(activeTopics(sel[1]), [])
  assert.equal(countText(sel[0]), '1 de 2')
  assert.equal(countText(initialSelection(PARSED)[1]), '1')
  assert.deepEqual(selectionTotals(sel), { topics: 1, hours: 1, sections: 1, known: 1, later: 1, all: 3, allOneHour: true })
  const all = selectionTotals(initialSelection(PARSED))
  assert.equal(all.hours, 3.5)
  assert.equal(all.allOneHour, false)
})

test('textos do painel: seleção e o que ficou de fora', () => {
  const t = { topics: 1, hours: 1, sections: 1, known: 1, later: 1 }
  assert.equal(selectionText(t), '1 h de estudo, em 1 seção do arquivo. 1 tópico ficou de fora por "Já sei" e 1 fica para depois.')
  assert.equal(selectionText({ ...t, sections: 4, hours: 13, known: 3, later: 2 }),
    '13 h de estudo, em 4 seções do arquivo. 3 tópicos ficaram de fora por "Já sei" e 2 ficam para depois.')
  assert.equal(selectionText({ ...t, known: 0, later: 0 }), '1 h de estudo, em 1 seção do arquivo.')
  assert.equal(selectionText({ ...t, known: 0, later: 2 }), '1 h de estudo, em 1 seção do arquivo. 2 tópicos ficam para depois.')
  assert.equal(outText({ known: 3, later: 2 }), 'Ficaram de fora: 3 tópicos do arquivo por "Já sei" e 2 para depois.')
  assert.equal(outText({ known: 1, later: 0 }), 'Ficaram de fora: 1 tópico do arquivo por "Já sei".')
  assert.equal(outText({ known: 0, later: 0 }), '')
})

test('sugestão de "Juntar"', () => {
  const sugs = [{ section_key: 's2', target: NODE, score: 0.8 }]
  assert.equal(suggestionFor(sugs, 's1'), null)
  assert.equal(suggestionFor(null, 's1'), null)
  assert.equal(suggestionText(suggestionFor(sugs, 's2')), 'Parecida com o tópico Tópico X, da Trilha 1.')
  assert.equal(suggestionText({ target: { ...NODE, track: undefined } }), 'Parecida com o tópico Tópico X.')
  assert.equal(suggestionText({ target: { type: 'section', id: 'trilha-1', title: 'Trilha 1' } }), 'Parecida com a trilha Trilha 1.')
})

test('importBody leva só as seções com tópicos que entram', () => {
  let sel = initialSelection(PARSED)
  sel = setTarget(sel, 's2', { type: 'section', id: 'trilha-1' })
  assert.deepEqual(importBody('ai-engineer', sel), {
    roadmap_id: 'ai-engineer',
    sections: [
      { title: 'Seção A', target: { type: 'new_section', id: '' }, items: [{ title: 'Tópico 1', hours: 1, url: LINK }] },
      { title: 'Seção B', target: { type: 'section', id: 'trilha-1' }, items: [{ title: 'Tópico 3', hours: 2.5, url: '' }] },
    ],
  })
  assert.deepEqual(importBody('ai-engineer', toggleInclude(toggleInclude(sel, 's1'), 's2')).sections, [])
})

test('planRows descreve o destino de cada seção', () => {
  let sel = initialSelection(PARSED)
  sel = join(sel, 's2', NODE)
  assert.deepEqual(planRows(sel, TRACKS), [
    { key: 's1', title: 'Seção A', what: 'Tópico novo', track: 'Trilha nova', items: '1 item' },
    { key: 's2', title: 'Seção B', what: 'Junta com o tópico Tópico X', track: 'Trilha 1', items: '1 item' },
  ])
  sel = setTarget(sel, 's2', { type: 'section', id: 'trilha-1' })
  assert.equal(planRows(sel, TRACKS)[1].track, 'Trilha 1')
})

test('previewText e finishText', () => {
  assert.equal(previewText({ topics_new: 3, items_new: 13 }, true), '3 tópicos novos e 13 itens a mais, de 1 h cada.')
  assert.equal(previewText({ topics_new: 0, items_new: 1 }, false), '1 item a mais.')
  assert.deepEqual(finishText('2027-06-30', '2027-07-13'), { before: '30 jun', after: '13 jul 2027' })
  assert.deepEqual(finishText('2026-12-30', '2027-01-04'), { before: '30 dez 2026', after: '4 jan 2027' })
  assert.deepEqual(finishText('2027-06-30', '2027-06-30'), { before: '', after: '30 jun 2027' })
  assert.deepEqual(finishText(null, '2027-06-30'), { before: '', after: '30 jun 2027' })
  assert.equal(finishText('2027-06-30', null).after, 'Sem previsão de término nos próximos 3 anos')
})

test('newContent: trilhas pelo destino e juntadas no mesmo tópico viram um tópico só', () => {
  const parsed = { ...PARSED, sections: [...PARSED.sections, {
    key: 's3', title: 'Seção C', topics: [{ key: 's3-t1', title: 'Tópico 4', hours: 1, url: null, known: false }],
  }] }
  let sel = initialSelection(parsed)
  sel = join(sel, 's2', NODE)
  sel = join(sel, 's3', NODE)
  const content = newContent(sel, TRACKS)
  assert.deepEqual(content.sections.map((s) => s.title), ['Seção A', 'Trilha 1'])
  const [a, b] = content.sections.map((s) => s.nodes)
  assert.equal(a.length, 1)
  assert.equal(a[0].title, 'Seção A')
  assert.equal(b.length, 1)
  assert.equal(b[0].title, 'Tópico X')
  assert.equal(b[0].items, 2)
  assert.equal(b[0].hours, 3.5)
  assert.deepEqual(b[0].importItems.map((it) => it.title), ['Tópico 3', 'Tópico 4'])
  assert.equal(newText(content, false), '2 tópicos e 3 itens.')
  assert.deepEqual(sectionsBody(content)[1], {
    title: 'Trilha 1',
    topics: [{ title: 'Tópico X', items: [{ title: 'Tópico 3', hours: 2.5, url: '' }, { title: 'Tópico 4', hours: 1, url: '' }] }],
    materials: [],
  })
})

test('newContent com trilha existente usa o nome dela', () => {
  const sel = setTarget(initialSelection(PARSED), 's2', { type: 'section', id: 'trilha-1' })
  const content = newContent(sel, TRACKS)
  assert.deepEqual(content.sections.map((s) => [s.title, s.nodes.map((n) => n.title)]), [['Seção A', ['Seção A']], ['Trilha 1', ['Seção B']]])
  assert.equal(newText(content, true), '2 tópicos e 2 itens, de 1 h cada.')
})
