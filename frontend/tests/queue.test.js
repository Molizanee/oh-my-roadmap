// Tela "Conteúdo e ordem" (#51, PR 1): itens e horas. Dados de exemplo fictícios, no formato de /api/queue.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { api } from '../src/api.js'
import { linkError } from '../src/content.js'
import {
  HOURS_RULE, LEAVE_SLOW_MS, LIST_STALE, LOCKED_SHEET_NOTE, SAVE_FAILED_NOTHING, SAVE_LIMIT_MS, SAVE_LOST, editBody, exitDoor, failureView, findItem, finishText, finishesItem,
  formDirty, formErrors, hoursChanged, hoursDialog, hoursError, hoursInput, itemNameError, itemPhoneText, itemStatusText, latestForecast, leftText, limited,
  nameCounter, nodeSizeText, oneAtATime, parseHours, removeItemDialog, removeNeedsConfirm, saveLine, staleList, stepHours, studiedText, totalsText,
  visibleNodes,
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

test('item com horas antigas fora da regra: dá para mudar só o nome ou só o link', () => {
  for (const hours of [0.25, 0.75, 100, 1 / 3]) {
    const it = item({ hours })
    const form = { title: it.title, hours: hoursInput(hours), url: '' }
    assert.deepEqual(formErrors({ ...form, title: 'Nome novo' }, linkError, it), {}, `${hours} h, nome`)
    assert.deepEqual(editBody(it, { ...form, title: 'Nome novo' }), { title: 'Nome novo' })
    assert.deepEqual(formErrors({ ...form, url: 'https://exemplo.invalid/a' }, linkError, it), {}, `${hours} h, link`)
    assert.deepEqual(editBody(it, { ...form, url: 'https://exemplo.invalid/a' }), { url: 'https://exemplo.invalid/a' })
    assert.equal(hoursChanged(it, ` ${hoursInput(hours)} `), false)
  }
  assert.equal(hoursChanged(item({ hours: 0.25 }), '0.25'), false)
})

test('item com horas antigas fora da regra: quando as horas mudam, vale a regra nova', () => {
  const errors = (hours, text) => formErrors({ title: 'Item 1', hours: text, url: '' }, linkError, item({ hours }))
  assert.deepEqual(errors(0.25, '0,3'), { hours: 'O mínimo é 0,5 h.' })
  assert.deepEqual(errors(0.75, '1,25'), { hours: 'Use horas de meia em meia: 1 ou 1,5.' })
  assert.deepEqual(errors(100, '99,5'), { hours: 'O máximo é 99 h.' })
  assert.deepEqual(errors(100, ''), { hours: HOURS_RULE })
  assert.deepEqual(errors(0.25, '0,5'), {})
  assert.deepEqual(editBody(item({ hours: 0.25 }), { title: 'Item 1', hours: '0,5', url: '' }), { hours: 0.5 })
})

test('link antigo fora da regra só é validado quando muda', () => {
  const it = item({ url: 'http://exemplo.invalid/antigo' })
  const form = { title: 'Nome novo', hours: '2', url: it.url }
  assert.deepEqual(formErrors(form, linkError, it), {})
  assert.deepEqual(editBody(it, form), { title: 'Nome novo' })
  assert.deepEqual(formErrors({ ...form, url: 'http://exemplo.invalid/novo' }, linkError, it), {
    url: 'Use um link que comece com https://',
  })
})

// Um pedido que o teste responde quando quer.
function deferred() {
  const d = {}
  d.promise = new Promise((resolve) => { d.resolve = resolve })
  return d
}
const tick = () => new Promise((resolve) => setImmediate(resolve))
const SAVED = { status: { kind: 'saved' }, result: true }
const FAILED = { status: { kind: 'error', message: 'Falhou.' }, result: false }

test('salvar as horas não desliga os outros botões, e os pedidos vão um de cada vez', async () => {
  const shown = []
  const started = []
  const save = saveLine((s) => shown.push(s))
  const hours = deferred()
  const remove = deferred()
  const first = save(() => { started.push('horas'); return hours.promise }, true)
  assert.deepEqual(shown.at(-1), { kind: 'saving', field: true })
  const second = save(() => { started.push('remover'); return remove.promise })
  assert.deepEqual(shown.at(-1), { kind: 'saving', field: false })
  await tick()
  assert.deepEqual(started, ['horas'])
  hours.resolve(SAVED)
  assert.equal(await first, true)
  await tick()
  assert.deepEqual(started, ['horas', 'remover'])
  assert.deepEqual(shown.at(-1), { kind: 'saving', field: false })
  remove.resolve(SAVED)
  assert.equal(await second, true)
  assert.deepEqual(shown.at(-1), { kind: 'saved' })
})

test('falha de um salvamento continua na tela quando o seguinte da fila dá certo', async () => {
  const shown = []
  const save = saveLine((s) => shown.push(s))
  const [a, b] = await Promise.all([save(async () => FAILED, true), save(async () => SAVED)])
  assert.deepEqual([a, b], [false, true])
  assert.deepEqual(shown.at(-1), FAILED.status)
  assert.equal(await save(async () => SAVED), true)
  assert.deepEqual(shown.at(-1), { kind: 'saved' })
})

// Uma porta de saída com a fila de verdade: `out` guarda para onde saiu e `views`, os avisos.
function doorway(slowMs) {
  const t = { statuses: [], views: [], out: [], stayed: 0 }
  t.save = saveLine((s) => t.statuses.push(s))
  t.door = exitDoor(t.save, (v) => t.views.push(v), slowMs)
  t.leave = (to = 'editar') => t.door.leave(() => t.out.push(to), () => { t.stayed += 1 })
  return t
}

test('sair sem nada pendente sai na hora', () => {
  const t = doorway()
  t.leave()
  assert.deepEqual([t.out, t.views, t.stayed], [['editar'], [''], 0])
})

test('sair com mudança pendente espera a fila toda e só então sai', async () => {
  const t = doorway()
  const hours = deferred()
  const order = deferred()
  t.save(() => hours.promise, true)
  t.save(() => order.promise)
  const leaving = t.leave()
  assert.deepEqual([t.out, t.views], [[], ['waiting']])
  hours.resolve(SAVED)
  await tick()
  assert.deepEqual(t.out, [])
  t.leave('ignorada') // Voltar e Esc repetidos: uma saída só
  order.resolve(SAVED)
  await leaving
  assert.deepEqual([t.out.length, t.views.at(-1), t.stayed], [1, '', 0])
})

test('sair com falha fica na tela; tentar de novo salva e sai', async () => {
  const t = doorway()
  const first = deferred()
  t.save(() => first.promise, true)
  const leaving = t.leave()
  first.resolve(FAILED)
  await leaving
  assert.deepEqual([t.out, t.views.at(-1), t.stayed], [[], 'failed', 1])
  assert.deepEqual(t.statuses.at(-1), FAILED.status)
  t.save(async () => SAVED, true)
  await t.door.again()
  assert.deepEqual([t.out, t.views.at(-1), t.stayed], [['editar'], '', 1])
})

test('falha que chega logo antes de sair também segura a tela; sair de novo sai', async () => {
  const t = doorway()
  await t.save(async () => FAILED, true)
  t.leave()
  assert.deepEqual([t.out, t.views, t.stayed], [[], ['failed'], 1])
  t.leave()
  assert.deepEqual(t.out, ['editar'])
})

test('falha com "Sair assim mesmo" sai', async () => {
  const t = doorway()
  t.save(async () => FAILED, true)
  await t.leave()
  t.door.force()
  assert.deepEqual([t.out, t.views.at(-1)], [['editar'], ''])
})

test('espera longa oferece "Sair agora" e não prende a pessoa', async () => {
  const t = doorway(5)
  const answer = deferred()
  t.save(() => answer.promise, true)
  const leaving = t.leave()
  await new Promise((done) => { setTimeout(done, 30) })
  assert.deepEqual([t.out, t.views], [[], ['waiting', 'slow']])
  t.door.force()
  assert.deepEqual(t.out, ['editar'])
  answer.resolve(SAVED) // a resposta atrasada não sai uma segunda vez
  await leaving
  assert.deepEqual([t.out, t.views.at(-1)], [['editar'], ''])
  assert.ok(LEAVE_SLOW_MS < SAVE_LIMIT_MS)
})

test('espera longa que termina bem sai sozinha', async () => {
  const t = doorway(5)
  const answer = deferred()
  t.save(() => answer.promise, true)
  const leaving = t.leave()
  await new Promise((done) => { setTimeout(done, 30) })
  answer.resolve(SAVED)
  await leaving
  assert.deepEqual([t.out, t.views.at(-1)], [['editar'], ''])
})

test('link do topo durante a espera muda o destino; tela fechada por fora cancela a espera', async () => {
  const t = doorway()
  const a = deferred()
  t.save(() => a.promise)
  const leaving = t.leave()
  t.leave('roadmaps')
  a.resolve(SAVED)
  await leaving
  assert.deepEqual(t.out, ['roadmaps'])

  const gone = doorway()
  const b = deferred()
  gone.save(() => b.promise)
  const waiting = gone.leave()
  gone.door.cancel()
  b.resolve(SAVED)
  await waiting
  assert.deepEqual(gone.out, [])
})

test('Voltar e depois um link do topo: se o envio falhar, o endereço do link é desfeito', async () => {
  const t = doorway()
  const answer = deferred()
  t.save(() => answer.promise, true)
  let address = '#roadmaps' // o clique no link já mudou o endereço
  const leaving = t.door.leave(() => t.out.push('editar')) // Voltar não tem endereço para desfazer
  t.door.leave(() => t.out.push('roadmaps'), () => { address = '#editar' })
  answer.resolve(FAILED)
  await leaving
  assert.deepEqual([t.out, t.views.at(-1), address], [[], 'failed', '#editar'])
  // Dois links: vale o endereço de antes do primeiro.
  const two = doorway()
  const b = deferred()
  two.save(() => b.promise, true)
  const undone = []
  const first = two.door.leave(() => {}, () => undone.push('primeiro'))
  two.door.leave(() => {}, () => undone.push('segundo'))
  b.resolve(FAILED)
  await first
  assert.deepEqual(undone, ['primeiro'])
})

test('horas inválidas no campo: a tela mostra o erro e fica, por qualquer saída; "Sair sem salvar" sai', () => {
  const t = doorway()
  let shown = 0
  t.door.draft('i1', () => { shown += 1 })
  t.door.leave(() => t.out.push('editar')) // Voltar e Esc
  assert.deepEqual([t.out, t.views.at(-1), shown], [[], 'draft', 1])
  t.leave('roadmaps') // link do topo, menu do celular e voltar do navegador: o endereço volta também
  assert.deepEqual([t.out, t.views.at(-1), shown, t.stayed], [[], 'draft', 2, 1])
  t.door.discard()
  assert.deepEqual([t.out, t.views.at(-1)], [['roadmaps'], ''])

  // Corrigir ou desfazer o valor tira o aviso, e a saída volta ao normal.
  const fixed = doorway()
  fixed.door.draft('i1', () => {})
  fixed.leave()
  fixed.door.draft('i1', null)
  assert.equal(fixed.views.at(-1), '')
  fixed.leave()
  assert.deepEqual(fixed.out, ['editar'])
})

test('horas inválidas com outro envio pendente: "Sair sem salvar" ainda espera o envio e avisa se falhar', async () => {
  const t = doorway()
  const answer = deferred()
  t.save(() => answer.promise, true)
  t.door.draft('i1', () => {})
  t.leave()
  assert.deepEqual([t.out, t.views.at(-1)], [[], 'draft'])
  const leaving = t.door.discard()
  assert.deepEqual([t.out, t.views.at(-1)], [[], 'waiting'])
  answer.resolve(FAILED)
  await leaving
  assert.deepEqual([t.out, t.views.at(-1)], [[], 'failed'])
  t.save(async () => SAVED, true)
  await t.door.again()
  assert.deepEqual(t.out, ['editar'])

  // Valor digitado enquanto a saída esperava: a tela também fica.
  const late = doorway()
  const b = deferred()
  late.save(() => b.promise, true)
  const waiting = late.leave()
  late.door.draft('i1', () => {})
  b.resolve(SAVED)
  await waiting
  assert.deepEqual([late.out, late.views.at(-1), late.stayed], [[], 'draft', 1])
})

test('formulário do item: só mudança que se perderia conta como não salva', () => {
  const it = item({ url: 'https://exemplo.invalid/a' })
  const form = { title: 'Item 1', hours: '2', url: 'https://exemplo.invalid/a' }
  assert.equal(formDirty(form, it), false) // aberto sem mudança
  assert.equal(formDirty({ ...form, title: ' Item 1 ', hours: '2,0' }, it), false) // o mesmo valor
  for (const change of [{ title: 'Nome novo' }, { title: '' }, { hours: '3' }, { hours: '120' }, { hours: '' }, { url: '' }]) {
    assert.equal(formDirty({ ...form, ...change }, it), true, JSON.stringify(change))
  }
  assert.equal(formDirty({ title: 'Nome', hours: '2', url: '' }, item({ title: ' Nome ' })), false) // nome antigo com espaço
  // Item novo: o formulário vazio, com 1 h, não segura.
  const blank = { title: '', hours: '1', url: '' }
  assert.equal(formDirty(blank), false)
  for (const change of [{ title: 'Item' }, { hours: '1,5' }, { url: 'https://exemplo.invalid/a' }]) {
    assert.equal(formDirty({ ...blank, ...change }), true, JSON.stringify(change))
  }
})

test('formulário com mudança não salva: se o envio falha, "Tentar de novo" salva e sai', async () => {
  const t = doorway()
  t.save(async () => FAILED) // enviando, o formulário não conta: quem segura é o salvamento
  await t.leave()
  assert.deepEqual([t.out, t.views.at(-1)], [[], 'failed'])
  t.door.draft('form', () => {}) // a falha devolve a mudança ao formulário
  t.save(async () => SAVED)
  const again = t.door.again()
  assert.equal(t.views.at(-1), 'waiting')
  setTimeout(() => t.door.draft('form', null)) // a tela se redesenha com o valor salvo
  await again
  assert.deepEqual([t.out, t.views.at(-1)], [['editar'], ''])

  // Sem tentar de novo: "Sair sem salvar" sai direto, sem um segundo aviso da mesma falha.
  const gone = doorway()
  await gone.save(async () => FAILED)
  gone.door.draft('form', () => {})
  gone.leave()
  assert.deepEqual([gone.out, gone.views.at(-1)], [[], 'draft'])
  gone.door.discard()
  assert.deepEqual(gone.out, ['editar'])
})

test('previsão: se o último pedido falha a tela fica sabendo, e resposta antiga não passa por cima', async () => {
  const shown = []
  const ask = latestForecast((s, detail) => shown.push([s, detail]))
  await ask(async () => 'primeira', 'a')
  await ask(async () => { throw new Error('500') }, 'b')
  assert.deepEqual(shown, [['primeira', 'a'], [null, 'b']])
  await assert.doesNotReject(ask(() => limited((s) => new Promise((_resolve, reject) => {
    s.addEventListener('abort', () => reject(s.reason))
  }), 5), 'c')) // tempo esgotado
  assert.deepEqual(shown.at(-1), [null, 'c'])

  // O pedido antigo responde (ou falha) depois do novo: não muda nada.
  const slow = deferred()
  const older = ask(() => slow.promise, 'antigo')
  await ask(async () => 'nova', 'novo')
  slow.resolve('velha')
  await older
  assert.deepEqual(shown.at(-1), ['nova', 'novo'])
  const late = deferred()
  const failing = ask(async () => { await late.promise; throw new Error('500') }, 'antigo')
  await ask(async () => 'mais nova', 'novo')
  late.resolve()
  await failing
  assert.deepEqual(shown.at(-1), ['mais nova', 'novo'])
  assert.equal(shown.length, 5)

  assert.match(SCREEN, /setForecastFailed\(s \? null : \{ forOrder \}\)\n\s+setSummary\(s\)/)
  assert.match(SCREEN, /Não deu para atualizar a previsão\. <button[^>]*onClick=\{onRetry\}>Tentar de novo</)
  assert.doesNotMatch(SCREEN, /await (refreshSummary|askForecast)/)
})

test('tópico salvo com a leitura da fila travada: a saída não espera nem avisa', async () => {
  const t = doorway(5)
  const stale = staleList(t.save)
  let reads = 0
  const reload = () => { reads += 1; return t.save.read(() => new Promise(() => {})) } // /api/queue sem resposta
  void t.save(async () => { stale.mark(); return SAVED }).then(() => stale.catchUp(reload))
  await t.leave()
  assert.deepEqual([t.out, t.views, reads, stale.pending()], [['editar'], ['waiting', ''], 1, true])

  // A leitura descartada por outro salvamento é refeita no fim dele, a não ser que ele traga a fila.
  await t.save(async () => FAILED).then(() => stale.catchUp(reload))
  assert.equal(reads, 2)
  stale.clear()
  stale.catchUp(reload)
  assert.equal(reads, 2)

  // Na tela, a rota do tópico é o salvamento inteiro; a fila vem no fim, com tempo limite e aviso próprio.
  assert.match(SCREEN, /run\(\(signal\) => api\.addNode\(sectionId, title, signal\), \{\n\s+retry: false, readAfter: /)
  assert.doesNotMatch(SCREEN, /return api\.queue\(/)
  assert.match(SCREEN, /\.then\(\(result\) => \{\n\s+stale\.catchUp\(reload\)/)
  assert.match(SCREEN, /stale\.pending\(\) \? \(\) => q\.limited\(api\.queue, q\.READ_LIMIT_MS\) : api\.queue/)
  assert.match(SCREEN, /const what = stale\.pending\(\) \? q\.LIST_STALE : q\.LIST_FAILED/)
  assert.match(LIST_STALE, /o que já foi salvo continua salvo/)
})

test('busca que responde depois de um salvamento é descartada', async () => {
  const save = saveLine(() => {})
  const late = deferred()
  const focus = save.read(() => late.promise)
  await save(async () => SAVED, true)
  late.resolve({ hours: 'antigas' })
  assert.equal(await focus, null)
  // Durante um salvamento e quando outra busca saiu depois, também.
  const answer = deferred()
  const saving = save(() => answer.promise)
  assert.equal(await save.read(async () => ({ hours: 'antigas' })), null)
  answer.resolve(SAVED)
  await saving
  const slow = deferred()
  const older = save.read(() => slow.promise)
  assert.deepEqual(await save.read(async () => ({ hours: 'novas' })), { hours: 'novas' })
  slow.resolve({ hours: 'antigas' })
  assert.equal(await older, null)
  await assert.rejects(save.read(async () => { throw new Error('500') }), /500/)
})

test('pedido sem resposta é abandonado no tempo limite', async () => {
  let signal
  const hang = (s) => new Promise((_resolve, reject) => {
    signal = s
    s.addEventListener('abort', () => reject(s.reason))
  })
  await assert.rejects(limited(hang, 5), (e) => failureView(e).message === SAVE_LOST)
  assert.equal(signal.aborted, true)
  assert.equal(await limited(async () => 'ok', 1000), 'ok')
})

test('clique duplo em Salvar ou Adicionar manda um pedido só', async () => {
  const once = oneAtATime()
  const answer = deferred()
  let sent = 0
  const send = () => { sent += 1; return answer.promise }
  const first = once(send)
  assert.equal(await once(send), false)
  assert.equal(sent, 1)
  answer.resolve(true)
  assert.equal(await first, true)
  assert.equal(await once(async () => true), true)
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
  assert.deepEqual(failureView(new TypeError('Failed to fetch')), { kind: 'message', message: SAVE_LOST, reload: true, retry: true })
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
const APP = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8')
const CSS = readFileSync(new URL('../src/components/ContentScreen.css', import.meta.url), 'utf8')

test('a tela abre só no Editar roadmap, pelo botão do bloco de trilhas', () => {
  assert.match(BLOCKS, /Editar conteúdo e ordem ›/)
  assert.match(FORM, /onOpenQueue=\{creating \? null : openQueue\}/)
  // Esc dentro da tela nova não fecha o Editar roadmap junto.
  assert.match(FORM, /e\.key === 'Escape' && !queueOpenRef\.current && close\(\)/)
})

test('a tela trava as horas e a remoção do item com sessão aberta', () => {
  assert.match(SCREEN, /disabled=\{disabled \|\| saving \|\| item\.locked\}/)
  assert.match(SCREEN, /className="danger" disabled=\{item\.locked\}/)
  assert.match(SCREEN, /LOCKED_SHEET_NOTE/)
  assert.ok(LOCKED_SHEET_NOTE.includes('Termine ou cancele a sessão'))
})

test('o campo de horas salva sem desligar os botões; formulários mandam um pedido por vez', () => {
  assert.match(SCREEN, /const busy = status\.kind === 'saving' && !status\.field/)
  assert.match(SCREEN, /ask\(q\.hoursDialog\(item, hours\), call, \{ field: true \}\)/)
  assert.match(SCREEN, /run\(call, \{ field: true \}\)/)
  // Esc desfaz: a saída do campo que ele provoca não pode salvar o texto digitado.
  assert.match(SCREEN, /if \(undo \|\| !q\.hoursChanged\(item, text\)\) return reset\(\)/)
  assert.match(SCREEN, /once\(async \(\) => \{\n\s+setSending\(true\)\n\s+try \{\n\s+return await onSubmit\(form\)/)
  assert.match(SCREEN, /once\(\(\) => onAdd\(/)
  assert.match(SCREEN, /q\.formErrors\(form, linkError, item\)/)
})

test('todo jeito de sair da tela espera o que falta salvar e leva os números novos', () => {
  assert.match(SCREEN, /const close = useCallback\(\(\) => leave\(/)
  assert.match(SCREEN, /leaveRef\.current = leave/)
  assert.match(APP, /return leaveRef\.current\(\(\) => \{/)
  assert.match(APP, /<RoadmapForm plan=\{plan\} onClose=\{closeEditing\} onSaved=\{saved\} leaveRef=\{leaveRef\} \/>/)
  assert.match(SCREEN, /save\.idle\(\)\.then\(\(\) => changed\.current && late\.current\(\)\)/)
  assert.match(FORM, /if \(contentChanged\.current\) void savedRef\.current\(\)/)
  assert.match(SCREEN, /save\.read\(\n/)
  assert.match(SCREEN, /q\.limited\(call, q\.SAVE_LIMIT_MS\)/)
})

test('o campo da linha avisa a saída com horas inválidas, e o formulário, com qualquer mudança não salva', () => {
  assert.match(SCREEN, /const draftError = q\.hoursChanged\(item, text\) \? q\.hoursError\(text\) : ''\n\s+useDraft\(draftError,/)
  assert.match(SCREEN, /useDraft\(dirty && !sending,/)
  assert.match(SCREEN, /const dirty = q\.formDirty\(.*, item\)/)
  assert.match(SCREEN, /<DraftContext value=\{door\.draft\}>/)
  assert.match(SCREEN, /onClick=\{onDiscard\}>Sair sem salvar</)
  assert.match(SCREEN, /onDiscard=\{door\.discard\}/)
})

test('celular: o painel "Como vai ficar" fica só no rodapé', () => {
  // RoadmapForm.css dá top: 24px ao painel; sem o top: auto ele cobre a tela inteira.
  const phone = CSS.slice(CSS.indexOf('@media (max-width: 767px)'))
  const panel = phone.match(/\.cq-panel\.rf-preview \{[^}]*\}/)[0]
  assert.match(panel, /position: fixed; top: auto; left: 0; right: 0; bottom: 0;/)
})

test('celular: folha de baixo, alvos de 44 px e campos de 16 px', () => {
  const phone = CSS.slice(CSS.indexOf('@media (max-width: 767px)'))
  assert.match(phone, /\.cq-sheet-wrap \{ position: fixed/)
  assert.match(phone, /\.cq \.input \{ font-size: 16px; \}/)
  assert.match(phone, /\.cq-step \{ display: inline-flex; width: 44px; height: 44px/)
  assert.doesNotMatch(CSS, /!important/)
  assert.doesNotMatch(SCREEN, /key=\{(i|index)\}/)
})
