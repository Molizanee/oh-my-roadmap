// Tela "Conteúdo e ordem" (#51, PR 1): itens e horas. Dados de exemplo fictícios, no formato de /api/queue.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { api } from '../src/api.js'
import { linkError } from '../src/content.js'
import {
  HOURS_RULE, LOCKED_SHEET_NOTE, SAVE_FAILED_NOTHING, SAVE_LOST, editBody, failureView, findItem, finishText, finishesItem,
  formErrors, hoursDialog, hoursError, hoursInput, itemNameError, itemPhoneText, itemStatusText, leftText, nameCounter,
  nodeSizeText, parseHours, removeItemDialog, removeNeedsConfirm, stepHours, studiedText, totalsText, visibleNodes,
} from '../src/queue.js'

function item(over = {}) {
  return { id: 'i1', title: 'Item 1', hours: 2, url: null, status: 'pending', studied_min: 0, sessions: 0, locked: false, ...over }
}

const QUEUE = {
  sections: [{ id: 's1', title: 'Trilha 1' }, { id: 's2', title: 'Trilha 2' }],
  nodes: [
    { id: 'n1', section_id: 's1', title: 'Tópico 1', items: [item(), item({ id: 'i2', hours: 1.5 })] },
    { id: 'n2', section_id: 's2', title: 'Tópico 2', items: [item({ id: 'i3', hours: 4 })] },
    { id: 'n3', section_id: 's1', title: 'Tópico 3', items: [item({ id: 'i4', hours: 0.5 })] },
  ],
}

test('nome do item: vazio, só espaços e acima de 120 caracteres', () => {
  assert.equal(itemNameError(''), 'Escreva um nome para o item.')
  assert.equal(itemNameError('   '), 'Escreva um nome para o item.')
  assert.equal(itemNameError('x'.repeat(126)), 'O nome pode ter até 120 caracteres. Tire 6.')
  assert.equal(itemNameError(` ${'x'.repeat(120)} `), '')
  assert.equal(itemNameError('', 'o tópico'), 'Escreva um nome para o tópico.')
})

test('contador do nome aparece a partir de 100 caracteres e fica vermelho acima de 120', () => {
  assert.equal(nameCounter('x'.repeat(99)), null)
  assert.deepEqual(nameCounter('x'.repeat(100)), { text: '100 / 120', over: false })
  assert.deepEqual(nameCounter('x'.repeat(126)), { text: '126 / 120', over: true })
})

test('horas: vírgula ou ponto, de 0,5 a 99, de meia em meia', () => {
  assert.equal(parseHours('1,5'), 1.5)
  assert.equal(parseHours(' 2 '), 2)
  assert.ok(Number.isNaN(parseHours('')))
  assert.ok(Number.isNaN(parseHours('abc')))
  assert.ok(Number.isNaN(parseHours('1,5,5')))
  assert.ok(Number.isNaN(parseHours('-1')))
  assert.equal(hoursError('0,5'), '')
  assert.equal(hoursError('99'), '')
  assert.equal(hoursError('1.5'), '')
  assert.equal(hoursError('0,25'), 'O mínimo é 0,5 h.')
  assert.equal(hoursError('0'), 'O mínimo é 0,5 h.')
  assert.equal(hoursError('99,5'), 'O máximo é 99 h.')
  assert.equal(hoursError('1000'), 'O máximo é 99 h.')
  assert.equal(hoursError('1,25'), 'Use horas de meia em meia: 1 ou 1,5.')
  assert.equal(hoursError(''), HOURS_RULE)
  assert.equal(hoursError('dois'), HOURS_RULE)
  assert.equal(hoursInput(1.5), '1,5')
})

test('botões − e + andam meia hora sem sair de 0,5 a 99', () => {
  assert.equal(stepHours('1', 1), '1,5')
  assert.equal(stepHours('1,5', -1), '1')
  assert.equal(stepHours('0,5', -1), '0,5')
  assert.equal(stepHours('99', 1), '99')
  assert.equal(stepHours('', 1), '1,5')
})

test('textos da linha do item', () => {
  assert.equal(studiedText(240), '4 h')
  assert.equal(studiedText(90), '1h30')
  assert.equal(itemStatusText(item()), 'Não começou')
  assert.equal(itemStatusText(item({ studied_min: 90 })), '1h30 de 2 h feitos')
  assert.equal(itemStatusText(item({ status: 'done', studied_min: 90 })), 'Concluído')
  assert.equal(itemStatusText(item({ locked: true, studied_min: 90 })), 'Sessão aberta no timer')
  assert.equal(itemPhoneText(item({ studied_min: 90 })), '2 h · 1h30 feitos')
  assert.equal(itemPhoneText(item({ locked: true })), '2 h · Sessão aberta')
  assert.equal(nodeSizeText(QUEUE.nodes[0]), '2 itens · 3,5 h')
})

test('filtro por trilha guarda a posição na fila; totais do que aparece', () => {
  const all = visibleNodes(QUEUE)
  assert.deepEqual(all.map((n) => n.place), [1, 2, 3])
  assert.equal(totalsText(all), '3 tópicos · 4 itens · 8 h')
  const s1 = visibleNodes(QUEUE, 's1')
  assert.deepEqual(s1.map((n) => [n.id, n.place]), [['n1', 1], ['n3', 3]])
  assert.equal(totalsText(s1), '2 tópicos · 3 itens · 4 h')
  assert.equal(findItem(QUEUE, 'i3').node.id, 'n2')
  assert.equal(findItem(QUEUE, 'nada'), null)
})

test('salvar manda só o que mudou; link vazio tira o link', () => {
  const it = item({ url: 'https://exemplo.invalid/a' })
  assert.equal(editBody(it, { title: ' Item 1 ', hours: '2', url: 'https://exemplo.invalid/a' }), null)
  assert.deepEqual(editBody(it, { title: 'Nome novo', hours: '2', url: 'https://exemplo.invalid/a' }), { title: 'Nome novo' })
  assert.deepEqual(editBody(it, { title: 'Item 1', hours: '1,5', url: '' }), { hours: 1.5, url: '' })
})

test('erros do formulário por campo', () => {
  assert.deepEqual(formErrors({ title: 'Item', hours: '1', url: '' }, linkError), {})
  assert.deepEqual(formErrors({ title: '', hours: '0,25', url: 'http://exemplo.invalid' }, linkError), {
    title: 'Escreva um nome para o item.', hours: 'O mínimo é 0,5 h.', url: 'Use um link que comece com https://',
  })
})

test('abaixar as horas até o estudado pergunta antes de concluir', () => {
  const it = item({ studied_min: 90 })
  assert.equal(finishesItem(it, 1), true)
  assert.equal(finishesItem(it, 1.5), true)
  assert.equal(finishesItem(it, 2), false)
  assert.equal(finishesItem(item(), 0.5), false)
  assert.equal(finishesItem({ ...it, status: 'done' }, 1), false)
  const view = hoursDialog(it, 1)
  assert.equal(view.title, 'Mudar "Item 1" para 1 h?')
  assert.equal(view.text, 'Você já estudou 1h30 neste item. Com 1 h, ele fica concluído. Os minutos estudados continuam contando.')
  assert.equal(view.action, 'Salvar e concluir')
})

test('remover: sem tempo estudado sai direto; com tempo, o diálogo diz quanto sai do progresso', () => {
  assert.equal(removeNeedsConfirm(item()), false)
  const it = item({ studied_min: 90, sessions: 3 })
  assert.equal(removeNeedsConfirm(it), true)
  const view = removeItemDialog(it)
  assert.equal(view.title, 'Remover "Item 1"?')
  assert.equal(view.text, 'Você já estudou 1h30 neste item, em 3 sessões. Esse tempo sai do progresso do roadmap junto com o item. O que já contou em dias passados para a meta do dia, a sequência e os shields continua valendo.')
  assert.equal(view.note, 'Não dá para desfazer.')
  assert.equal(view.action, 'Remover item')
  assert.equal(view.danger, true)
  assert.match(removeItemDialog(item({ sessions: 0 }), 45).text, /^Você já estudou 45min neste item\. /)
})

test('falhas: o que a tela faz em cada resposta', () => {
  assert.deepEqual(failureView({ status: 409, detail: { reason: 'confirm', studied_min: 30 } }), { kind: 'confirm', studiedMin: 30 })
  const locked = failureView({ status: 409, detail: { reason: 'open_session', message: 'Sessão aberta.' } })
  assert.deepEqual(locked, { kind: 'message', message: 'Sessão aberta.', reload: true, retry: false })
  assert.equal(failureView({ status: 422, detail: [{ msg: 'O máximo é 99 h.' }] }).message, 'O máximo é 99 h.')
  assert.equal(failureView({ status: 422, detail: 'Limite de 3.000 itens por roadmap.' }).message, 'Limite de 3.000 itens por roadmap.')
  assert.deepEqual(failureView({ status: 500 }), { kind: 'message', message: SAVE_FAILED_NOTHING, reload: false, retry: true })
  assert.deepEqual(failureView(new TypeError('Failed to fetch')), { kind: 'message', message: SAVE_LOST, reload: true, retry: false })
})

test('previsão de término em semanas ou dias', () => {
  assert.equal(finishText('2030-03-04', '2030-03-25'), 'Em 3 semanas')
  assert.equal(finishText('2030-03-04', '2030-03-08'), 'Em 4 dias')
  assert.equal(finishText('2030-03-04', '2030-03-05'), 'Amanhã')
  assert.equal(finishText('2030-03-04', '2030-03-04'), 'Hoje')
  assert.equal(finishText('2030-03-04', null), 'Sem previsão nos próximos 3 anos')
  assert.equal(leftText({ hours_left: 24.5, hours_total: 30 }), 'Faltam 24h30 de 30 h.')
})

test('rotas dos itens', async () => {
  const calls = []
  const original = globalThis.fetch
  globalThis.fetch = async (url, options = {}) => {
    calls.push([url, options.method || 'GET', options.body])
    return { ok: true, status: 200, json: async () => ({}) }
  }
  try {
    await api.queue()
    await api.addItem({ node_id: 'n1', title: 'Item' })
    await api.editItem('i/1', { hours: 1 })
    await api.deleteItem('i1')
    await api.deleteItem('i1', true)
  } finally {
    globalThis.fetch = original
  }
  assert.deepEqual(calls, [
    ['/api/queue', 'GET', undefined],
    ['/api/items', 'POST', '{"node_id":"n1","title":"Item"}'],
    ['/api/items/i%2F1', 'PUT', '{"hours":1}'],
    ['/api/items/i1', 'DELETE', undefined],
    ['/api/items/i1?confirm=true', 'DELETE', undefined],
  ])
})

// Conferências no código da tela (sem navegador nos testes).
const SCREEN = readFileSync(new URL('../src/components/ContentScreen.jsx', import.meta.url), 'utf8')
const FORM = readFileSync(new URL('../src/components/RoadmapForm.jsx', import.meta.url), 'utf8')
const BLOCKS = readFileSync(new URL('../src/components/ContentBlocks.jsx', import.meta.url), 'utf8')
const CSS = readFileSync(new URL('../src/components/ContentScreen.css', import.meta.url), 'utf8')

test('a tela abre só no Editar roadmap, pelo botão do bloco de trilhas', () => {
  assert.match(BLOCKS, /Editar conteúdo e ordem ›/)
  assert.match(FORM, /onOpenQueue=\{creating \? null : openQueue\}/)
  // Esc dentro da tela nova não fecha o Editar roadmap junto.
  assert.match(FORM, /e\.key === 'Escape' && !queueOpenRef\.current && close\(\)/)
})

test('a tela trava as horas e a remoção do item com sessão aberta', () => {
  assert.match(SCREEN, /disabled=\{disabled \|\| item\.locked\}/)
  assert.match(SCREEN, /className="danger" disabled=\{item\.locked\}/)
  assert.match(SCREEN, /LOCKED_SHEET_NOTE/)
  assert.ok(LOCKED_SHEET_NOTE.includes('Termine ou cancele a sessão'))
})

test('celular: folha de baixo, alvos de 44 px e campos de 16 px', () => {
  const phone = CSS.slice(CSS.indexOf('@media (max-width: 767px)'))
  assert.match(phone, /\.cq-sheet-wrap \{ position: fixed/)
  assert.match(phone, /\.cq \.input \{ font-size: 16px; \}/)
  assert.match(phone, /\.cq-step \{ display: inline-flex; width: 44px; height: 44px/)
  assert.doesNotMatch(CSS, /!important/)
  assert.doesNotMatch(SCREEN, /key=\{(i|index)\}/)
})
