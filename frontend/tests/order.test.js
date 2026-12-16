// Tela "Conteúdo e ordem" (#51, PR 2): ordem da fila. Dados de exemplo fictícios, no formato de /api/queue.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { api } from '../src/api.js'
import { exitDoor, latestForecast, saveLine, savedNow, staleList } from '../src/queue.js'
import {
  ITEM_LOCKED_MOVE, cancelText, dropIndex, dropTarget, dropText, introText, isPicked, itemDrop, itemMoveBlock, itemTargets, keyTarget,
  moveInList, moveItemLocal, moveNodeLocal, moveTrackLocal, nodeDrop, nodeLocked, orderSavedView, outsideHandle, overText,
  pickText, placeText, preview, removeTopicLocal, renameTopicLocal, topicRemoveShape,
} from '../src/order.js'

function item(over = {}) {
  return { id: 'i1', title: 'Item 1', hours: 2, url: null, status: 'pending', studied_min: 0, sessions: 0, locked: false, ...over }
}

const QUEUE = {
  sections: [{ id: 's1', title: 'Trilha 1' }, { id: 's2', title: 'Trilha 2' }],
  nodes: [
    { id: 'n1', section_id: 's1', title: 'Tópico 1', items: [item(), item({ id: 'i2', hours: 1.5 })] },
    { id: 'n2', section_id: 's2', title: 'Tópico 2', items: [item({ id: 'i3', hours: 4 }), item({ id: 'i5', hours: 4 })] },
    { id: 'n3', section_id: 's1', title: 'Tópico 3', items: [item({ id: 'i4', hours: 0.5 })] },
  ],
}

const ids = (list) => list.map((x) => x.id)

test('mover na lista: para frente, para trás e fora da lista', () => {
  assert.deepEqual(moveInList(['a', 'b', 'c', 'd'], 0, 2), ['b', 'c', 'a', 'd'])
  assert.deepEqual(moveInList(['a', 'b', 'c', 'd'], 3, 0), ['d', 'a', 'b', 'c'])
  const same = ['a', 'b']
  assert.equal(moveInList(same, 1, 1), same)
  assert.equal(moveInList(same, 0, 2), same)
  assert.equal(moveInList(same, -1, 0), same)
})

test('soltar sobre a metade de cima entra antes; na de baixo, depois', () => {
  // [a, b, c, d]: a solto depois de c fica em 2; antes de c, em 1.
  assert.equal(dropIndex(0, 2, true), 2)
  assert.equal(dropIndex(0, 2, false), 1)
  // d solto antes de a vai para 0; depois de a, para 1.
  assert.equal(dropIndex(3, 0, false), 0)
  assert.equal(dropIndex(3, 0, true), 1)
  // Sobre ele mesmo não muda.
  assert.equal(dropIndex(1, 1, false), 1)
  assert.equal(dropIndex(1, 1, true), 1)
})

// Elemento falso: só o que dropTarget usa (closest, dataset e a caixa da linha, de 100 a 140 px).
function el(attrs, parent = null) {
  const node = {
    dataset: Object.fromEntries(Object.entries(attrs).map(([k, v]) => [k.replace('data-', ''), v])),
    getBoundingClientRect: () => ({ top: 100, height: 40 }),
  }
  node.closest = (sel) => {
    const key = sel.slice(1, -1)
    if (key in attrs) return node
    return parent ? parent.closest(sel) : null
  }
  return node
}

test('arraste com o mouse: tópico sobre tópico, trilha e lugar vazio', () => {
  const node = { kind: 'node', id: 'n1' }
  assert.deepEqual(dropTarget(QUEUE, node, el({ 'data-node': 'n3' }), 110), { over: 'n3', at: 'before' })
  assert.deepEqual(dropTarget(QUEUE, node, el({ 'data-node': 'n3' }), 130), { over: 'n3', at: 'after' })
  assert.deepEqual(dropTarget(QUEUE, node, el({ 'data-track': 's2' }), 0), { track: 's2' })
  // A trilha atual não é alvo.
  assert.equal(dropTarget(QUEUE, node, el({ 'data-track': 's1' }), 0), null)
  assert.equal(dropTarget(QUEUE, node, el({}), 0), null)
  assert.equal(dropTarget(QUEUE, node, null, 0), null)
})

test('arraste com o mouse: item sobre item, sobre outro tópico e item único', () => {
  const n2 = el({ 'data-node': 'n2' })
  const i3 = el({ 'data-item': 'i3', 'data-parent': 'n2' }, n2)
  const own = el({ 'data-item': 'i2', 'data-parent': 'n1' }, el({ 'data-node': 'n1' }))
  const it = { kind: 'item', id: 'i1', nodeId: 'n1', single: false }
  assert.deepEqual(dropTarget(QUEUE, it, own, 130), { over: 'i2', at: 'after', node: 'n1' })
  assert.deepEqual(dropTarget(QUEUE, it, i3, 110), { over: 'i3', at: 'before', node: 'n2' })
  assert.deepEqual(dropTarget(QUEUE, it, n2, 0), { over: 'n2', at: 'into' })
  // Item não vai para trilha, nem "para dentro" do próprio tópico.
  assert.equal(dropTarget(QUEUE, it, el({ 'data-track': 's2' }), 0), null)
  assert.equal(dropTarget(QUEUE, it, el({ 'data-node': 'n1' }), 0), null)
  // O único item do tópico só muda de lugar dentro dele.
  const single = { kind: 'item', id: 'i4', nodeId: 'n3', single: true }
  assert.equal(dropTarget(QUEUE, single, i3, 110), null)
  assert.equal(dropTarget(QUEUE, single, n2, 0), null)
})

test('teclado: setas, Home e End ficam dentro da lista', () => {
  assert.equal(keyTarget(0, 'ArrowUp', 3), 0)
  assert.equal(keyTarget(1, 'ArrowUp', 3), 0)
  assert.equal(keyTarget(2, 'ArrowDown', 3), 2)
  assert.equal(keyTarget(0, 'ArrowDown', 3), 1)
  assert.equal(keyTarget(2, 'Home', 3), 0)
  assert.equal(keyTarget(0, 'End', 3), 2)
  assert.equal(keyTarget(0, 'a', 3), null)
})

test('tópico na fila: a ordem nova aparece antes da resposta do servidor', () => {
  assert.deepEqual(ids(moveNodeLocal(QUEUE, 'n3', 0).nodes), ['n3', 'n1', 'n2'])
  assert.deepEqual(ids(moveNodeLocal(QUEUE, 'n1', 2).nodes), ['n2', 'n3', 'n1'])
  assert.deepEqual(ids(QUEUE.nodes), ['n1', 'n2', 'n3'])
})

test('durante a mudança: teclado mostra a ordem nova; mouse só renumera', () => {
  assert.deepEqual(preview(null, null, null), { view: null, places: null })
  assert.deepEqual(preview(QUEUE, null, null), { view: QUEUE, places: null })
  assert.deepEqual(ids(preview(QUEUE, { kind: 'node', id: 'n3', index: 0 }, null).view.nodes), ['n3', 'n1', 'n2'])
  const kbdItem = preview(QUEUE, { kind: 'item', id: 'i2', nodeId: 'n1', index: 0 }, null).view
  assert.deepEqual(ids(kbdItem.nodes[0].items), ['i2', 'i1'])
  const mouse = preview(QUEUE, null, { kind: 'node', id: 'n3', over: 'n1', at: 'before' })
  assert.equal(mouse.view, QUEUE)
  assert.deepEqual([...mouse.places], [['n3', 1], ['n1', 2], ['n2', 3]])
  assert.equal(preview(QUEUE, null, { kind: 'item', id: 'i1', over: 'i2', at: 'after' }).places, null)
})

test('marcas da linha: pega, soltar antes, depois ou dentro', () => {
  assert.equal(isPicked({ kind: 'node', id: 'n1' }, null, 'node', 'n1'), true)
  assert.equal(isPicked(null, { kind: 'item', id: 'i1' }, 'item', 'i1'), true)
  assert.equal(isPicked({ kind: 'item', id: 'n1' }, null, 'node', 'n1'), false)
  assert.equal(nodeDrop({ kind: 'node', over: 'n1', at: 'after' }, 'n1'), 'after')
  assert.equal(nodeDrop({ kind: 'item', over: 'n1', at: 'into' }, 'n1'), 'into')
  assert.equal(nodeDrop({ kind: 'item', over: 'n1', at: 'before' }, 'n1'), null)
  assert.equal(nodeDrop({ kind: 'node', track: 's2' }, 'n1'), null)
  assert.equal(nodeDrop(null, 'n1'), null)
  assert.equal(itemDrop({ kind: 'item', over: 'i2', at: 'before' }, 'i2'), 'before')
  assert.equal(itemDrop({ kind: 'item', over: 'n1', at: 'into' }, 'n1'), null)
  assert.equal(itemDrop({ kind: 'node', over: 'i2', at: 'before' }, 'i2'), null)
})

test('item no mesmo tópico e em outro, no fim ou numa posição', () => {
  const same = moveItemLocal(QUEUE, 'i2', 'n1', 0)
  assert.deepEqual(ids(same.nodes[0].items), ['i2', 'i1'])
  const end = moveItemLocal(QUEUE, 'i1', 'n2')
  assert.deepEqual(ids(end.nodes[0].items), ['i2'])
  assert.deepEqual(ids(end.nodes[1].items), ['i3', 'i5', 'i1'])
  const middle = moveItemLocal(QUEUE, 'i1', 'n2', 1)
  assert.deepEqual(ids(middle.nodes[1].items), ['i3', 'i1', 'i5'])
  // O item leva o progresso junto (o mesmo objeto).
  assert.equal(end.nodes[1].items[2], QUEUE.nodes[0].items[0])
  assert.equal(moveItemLocal(QUEUE, 'x', 'n2'), QUEUE)
  assert.equal(moveItemLocal(QUEUE, 'i1', 'x'), QUEUE)
})

test('mover para outro tópico: lista todos na ordem da fila e marca o atual', () => {
  const targets = itemTargets(QUEUE, 'i3')
  assert.deepEqual(targets.map((t) => [t.id, t.place, t.current]), [['n1', 1, false], ['n2', 2, true], ['n3', 3, false]])
})

test('item que não pode ir para outro tópico diz o motivo', () => {
  assert.equal(itemMoveBlock(QUEUE, 'i1'), '')
  assert.equal(itemMoveBlock(QUEUE, 'i4'), 'É o único item do tópico. Adicione outro item antes de mover este.')
  const locked = moveItemLocal(QUEUE, 'i1', 'n1')
  locked.nodes[0] = { ...locked.nodes[0], items: [item({ locked: true }), item({ id: 'i2' })] }
  assert.equal(itemMoveBlock(locked, 'i1'), ITEM_LOCKED_MOVE)
  assert.equal(nodeLocked(locked.nodes[0]), true)
  assert.equal(nodeLocked(QUEUE.nodes[1]), false)
})

test('página do tópico no celular: trilha, lugar na fila, itens e horas', () => {
  assert.equal(placeText(QUEUE, QUEUE.nodes[1]), 'Trilha 2 · 2º da fila · 2 itens · 8 h')
})

test('remover tópico usa o diálogo do Editar roadmap, com o progresso dos itens', () => {
  const node = { ...QUEUE.nodes[0], items: [item({ studied_min: 90, status: 'in_progress' }), item({ id: 'i2' })] }
  assert.deepEqual(topicRemoveShape(node), { id: 'n1', title: 'Tópico 1', items: 2, with_progress: 1, studied_min: 90 })
})

test('leitor de tela: pegar, mover, soltar e cancelar', () => {
  assert.equal(pickText('Tópico 2', 2, 5),
    'Tópico 2 pego, na posição 2 de 5. Use as setas para mover, Espaço para soltar e Esc para cancelar.')
  assert.equal(overText('Tópico 2', 1, 5), 'Tópico 2: posição 1 de 5.')
  assert.equal(dropText('Tópico 2', 1, 5), 'Tópico 2 solto na posição 1 de 5. Salvando a ordem.')
  assert.equal(cancelText('Tópico 2', 2), 'Movimento cancelado. Tópico 2 continua na posição 2.')
})

test('painel depois de salvar a ordem: previsão que muda e que continua igual', () => {
  assert.deepEqual(orderSavedView('Em 4 semanas', 'Em 3 semanas'), {
    title: '✓ Ordem salva · Previsão de término',
    change: 'Em 4 semanas antes, em 3 semanas',
    note: 'A agenda dos próximos dias foi refeita com a ordem nova.',
  })
  assert.equal(orderSavedView('Em 4 semanas', 'Em 3 semanas', true).note, 'A agenda dos próximos dias mudou com a ordem nova.')
  assert.equal(orderSavedView('Em 3 semanas', 'Em 3 semanas').change, 'Ordem salva. A previsão de término continua em 3 semanas.')
  assert.equal(orderSavedView('', 'Hoje').change, 'Ordem salva. A previsão de término continua hoje.')
})

test('rotas de ordem: tópico com índice; item com tópico e índice opcional', async () => {
  const calls = []
  const original = globalThis.fetch
  globalThis.fetch = async (url, init) => {
    calls.push([url, init.method, init.body])
    return { ok: true, status: 200, json: async () => ({}) }
  }
  try {
    await api.moveNode('n/1', 0)
    await api.moveItem('i1', 'n2')
    await api.moveItem('i1', 'n2', 3)
  } finally {
    globalThis.fetch = original
  }
  assert.deepEqual(calls.map((c) => [c[0], c[1], JSON.parse(c[2])]), [
    ['/api/nodes/n%2F1/position', 'PUT', { index: 0 }],
    ['/api/items/i1/position', 'PUT', { node_id: 'n2' }],
    ['/api/items/i1/position', 'PUT', { node_id: 'n2', index: 3 }],
  ])
})

test('a mensagem de item travado é a mesma do servidor', () => {
  const main = readFileSync(new URL('../../backend/app/main.py', import.meta.url), 'utf8')
  const flat = main.replaceAll(/"\s*\n\s*"/g, '')
  assert.ok(flat.includes(ITEM_LOCKED_MOVE))
})

// Conferências no código da tela (sem navegador nos testes).
const SCREEN = readFileSync(new URL('../src/components/ContentScreen.jsx', import.meta.url), 'utf8')
const CSS = readFileSync(new URL('../src/components/ContentScreen.css', import.meta.url), 'utf8')

test('celular: subir e descer com alvos de 44 px; com trilha escolhida, sem alça nem setas', () => {
  assert.match(SCREEN, /aria-label=\{`Subir \$\{title\}`\}/)
  assert.match(SCREEN, /aria-label=\{`Descer \$\{title\}`\}/)
  assert.match(CSS, /\.btn-icon\.cq-arrow, \.cq-updown-gap \{ width: 44px; height: 44px/)
  assert.match(CSS, /\.cq-option \{\n[^}]*min-height: 48px/)
  assert.match(SCREEN, /const canDrag = !filter/)
})

test('desktop: alça com instrução de teclado, anúncio para leitor de tela e arraste por ponteiro', () => {
  assert.match(SCREEN, /aria-describedby="cq-key-hint"/)
  assert.match(SCREEN, /<p className="cq-sr" aria-live="assertive">\{announce\}<\/p>/)
  assert.match(SCREEN, /setPointerCapture/)
  assert.doesNotMatch(SCREEN, /draggable/)
  // Sem biblioteca de arrastar: a tela só depende de react e react-dom.
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  assert.deepEqual(Object.keys(pkg.dependencies).filter((d) => !d.startsWith('@fontsource')).sort(), ['react', 'react-dom'])
})

test('desktop: subir e descer com um clique nos menus do tópico e do item (alternativa ao arraste)', () => {
  assert.match(SCREEN, />Subir uma posição</)
  assert.match(SCREEN, />Descer uma posição</)
  assert.match(SCREEN, /\{canOrder && !item\.locked && <StepButtons/)
  assert.match(SCREEN, /\{canOrder && !phone && <StepButtons/)
  assert.match(SCREEN, /handles\.current\.get\(id\)\?\.focus\(\)/)
})

test('teclado: clicar fora da alça do que está pego cancela; clicar na própria alça não', () => {
  const icon = {}
  const handle = { contains: (el) => el === handle || el === icon }
  assert.equal(outsideHandle(handle, handle), false)
  assert.equal(outsideHandle(handle, icon), false)
  assert.equal(outsideHandle(handle, {}), true)
  assert.equal(outsideHandle(undefined, {}), true)
  const effect = SCREEN.match(/if \(!o\.outsideHandle\([\s\S]*?\}, \[kbd\]\)/)?.[0] || ''
  assert.match(effect, /setKbd\(null\)/)
  assert.match(effect, /setAnnounce\(o\.cancelText\(kbd\.title, kbd\.from \+ 1\)\)/)
  assert.match(effect, /addEventListener\('pointerdown', onDown, true\)/)
  assert.match(effect, /removeEventListener\('pointerdown', onDown, true\)/)
})

test('mudar a trilha não muda a posição na fila', () => {
  const out = moveTrackLocal(QUEUE, 'n1', 's2')
  assert.deepEqual(ids(out.nodes), ids(QUEUE.nodes))
  assert.equal(out.nodes[0].section_id, 's2')
  assert.equal(QUEUE.nodes[0].section_id, 's1')
})

test('mudar a ordem com as horas ainda salvando não traz as horas antigas de volta', () => {
  // A fila que voltou do salvamento das horas, na ordem antiga, recebe a ordem nova.
  const served = {
    ...QUEUE, nodes: QUEUE.nodes.map((n) => ({ ...n, items: n.items.map((i) => (i.id === 'i1' ? { ...i, hours: 3 } : i)) })),
  }
  const out = moveItemLocal(served, 'i1', 'n1', 1)
  assert.deepEqual(out.nodes[0].items.map((i) => [i.id, i.hours]), [['i2', 1.5], ['i1', 3]])
  assert.match(SCREEN, /if \(apply\) setQueue\(apply\(saved\.current\)\)/)
  assert.match(SCREEN, /catch \(e\) \{[\s\S]*?if \(apply\) setQueue\(saved\.current\)/)
})

test('sair logo depois de mudar a ordem ou mover um item espera o salvamento, com tempo limite', () => {
  // Tudo passa pela mesma fila de salvamentos que a saída espera (exitDoor, em queue.test.js).
  assert.match(SCREEN, /return run\(call, \{ apply, readAfter, again: \(\) => saveOrder\(apply, call, readAfter\) \}\)/)
  assert.match(SCREEN, /\(signal\) => api\.moveNode\(nodeId, index, signal\)/)
  assert.match(SCREEN, /\(signal\) => api\.moveItem\(itemId, nodeId, index, signal\)/)
  assert.match(SCREEN, /api\.editNode\(nodeId, \{ section_id: sectionId \}, signal\)/)
  assert.match(SCREEN, /q\.limited\(api\.summary, q\.READ_LIMIT_MS\)/)
})

test('ordem salva com a previsão travada: a fila termina e a saída não espera nem avisa', async () => {
  const statuses = []
  const views = []
  const out = []
  const save = saveLine((s) => statuses.push(s))
  const door = exitDoor(save, (v) => views.push(v), 5)
  let asked = 0
  const stuck = () => { asked += 1; return new Promise(() => {}) } // /api/summary sem resposta
  void save(async () => savedNow(stuck))
  void door.leave(() => out.push('editar'))
  await new Promise((done) => { setTimeout(done, 30) })
  assert.deepEqual([asked, out, views], [1, ['editar'], ['waiting', '']])
  assert.deepEqual([save.busy(), statuses.at(-1)], [false, { kind: 'saved' }])
  // A tela usa este fim em todo salvamento e não espera a previsão em nenhum ponto.
  assert.match(SCREEN, /return q\.savedNow\(\(\) => refreshSummary\(true, Boolean\(apply\)\)\)/)
  assert.doesNotMatch(SCREEN, /await (refreshSummary|askForecast)/)
})

test('previsão que falha depois de mudar a ordem: "Tentar de novo" ainda mostra o antes e o agora', async () => {
  const shown = []
  const ask = latestForecast((s, detail) => shown.push([s, detail]))
  const detail = { keepBefore: true, forOrder: true }
  await ask(async () => { throw new Error('500') }, detail)
  await ask(async () => 'nova', detail)
  assert.deepEqual(shown, [[null, detail], ['nova', detail]])
  assert.match(SCREEN, /setForecastFailed\(s \? null : \{ forOrder \}\)\n\s+setSummary\(s\)/)
  assert.match(SCREEN, /onRetry=\{\(\) => refreshSummary\(true, forecastFailed\.forOrder\)\}/)
})

test('mover, renomear e remover tópico com a leitura da fila travada: a saída não espera nem avisa', async () => {
  const moved = (list) => moveTrackLocal(list, 'n1', 's2')
  const renamed = (list) => renameTopicLocal(list, 'n1', 'Nome novo')
  const removed = (list) => removeTopicLocal(list, 'n1')
  for (const change of [moved, renamed, removed]) {
    const views = []
    const out = []
    let shown = QUEUE
    let reads = 0
    const save = saveLine(() => {})
    const stale = staleList(save)
    const door = exitDoor(save, (v) => views.push(v), 5)
    const reload = () => { reads += 1; return save.read(() => new Promise(() => {})) } // /api/queue sem resposta
    void save(async () => {
      shown = change(shown)
      stale.mark()
      return savedNow(() => {})
    }).then(() => stale.catchUp(reload))
    await door.leave(() => out.push('editar'))
    assert.deepEqual([out, views, reads], [['editar'], ['waiting', ''], 1])
    assert.deepEqual(shown, change(QUEUE)) // a lista já mostra a mudança, sem esperar a leitura
  }
  assert.equal(moved(QUEUE).nodes[0].section_id, 's2')
  assert.deepEqual(renamed(QUEUE).nodes.map((n) => n.title), ['Nome novo', ...QUEUE.nodes.slice(1).map((n) => n.title)])
  assert.deepEqual(ids(removed(QUEUE).nodes), ids(QUEUE.nodes).slice(1))

  // Na tela, a rota do tópico é o salvamento inteiro, e a mudança entra na última fila do servidor.
  assert.match(SCREEN, /saveOrder\(apply, \(signal\) => api\.editNode\(nodeId, \{ section_id: sectionId \}, signal\), apply\)/)
  assert.match(SCREEN, /run\(\(signal\) => api\.editNode\(node\.id, \{ title \}, signal\), \{\n\s+readAfter: /)
  assert.match(SCREEN, /ask\(view, \(signal\) => api\.deleteNode\(node\.id, signal\), \{\n\s+readAfter: /)
  assert.match(SCREEN, /receive\(readAfter \? readAfter\(saved\.current\) : out\)\n\s+if \(readAfter\) stale\.mark\(\)/)
  assert.doesNotMatch(SCREEN, /return api\.queue\(/)
})

test('B23: o texto da tela fala das setas no celular e de arrastar no computador', () => {
  assert.match(introText(true), /Use as setas para mudar a ordem/)
  assert.doesNotMatch(introText(true), /rraste/)
  assert.match(introText(false), /Arraste para mudar a ordem/)
  assert.doesNotMatch(introText(false), /setas/)
  assert.match(SCREEN, /<p className="body-lead">\{o\.introText\(phone\)\}<\/p>/)
})

test('B21: "Mover para outro tópico" desligado não fica com a cor de ligado, no menu e no formulário', () => {
  assert.match(CSS, /\.cq \.ct-menu button:disabled[^{]*\{ color: var\(--color-muted\); cursor: default; \}/)
  assert.match(CSS, /\.cq-move-row:disabled \{ color: var\(--color-muted\); cursor: default; \}/)
  assert.match(SCREEN, /<button type="button" aria-expanded=\{moving\} disabled=\{Boolean\(moveBlock\)\}/)
  assert.match(SCREEN, /className="cq-move-row" disabled=\{Boolean\(moveBlock\)\}/)
})
