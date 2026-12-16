// Tela "Conteúdo e ordem" (#51, PR 2): ordem dos tópicos na fila e dos itens no tópico. Funções puras,
// testadas em tests/order.test.js.
//
// A fila é a ordem de estudo do roadmap inteiro: a agenda e a previsão de término seguem essa ordem.
// Cada movimento é salvo na hora (PUT /api/nodes/{id}/position e PUT /api/items/{id}/position) e o
// servidor devolve a fila como ficou. Antes da resposta a tela já mostra a ordem nova (moveNodeLocal e
// moveItemLocal); se der erro, volta para a fila de antes.

import { nodeSizeText } from './queue.js'

export const ITEM_LOCKED_MOVE =
  'Este item está com uma sessão aberta no timer. Termine ou cancele a sessão para mudar a ordem dele.'
export const DRAG_HINT = 'Ao soltar, a ordem é salva. A agenda dos próximos dias e a previsão de término mudam.'
export const ORDER_FAILED = 'Não deu para salvar. Nada foi alterado.'
export const KEY_HINT = 'Espaço pega o tópico ou o item. Setas movem, Espaço solta e Esc cancela.'

// ---------------------------------------------------------------- listas

// Tira da posição `from` e põe na `to` (índice final). Fora da lista, devolve a mesma lista.
export function moveInList(list, from, to) {
  if (from < 0 || from >= list.length || to < 0 || to >= list.length || from === to) return list
  const out = list.slice()
  const [x] = out.splice(from, 1)
  out.splice(to, 0, x)
  return out
}

// Onde o arrastado entra quando é solto sobre a linha `over` (metade de cima: antes; de baixo: depois).
// Devolve o índice final, contado como no servidor (a lista sem o arrastado).
export function dropIndex(from, over, after) {
  const to = over + (after ? 1 : 0)
  return from < to ? to - 1 : to
}

// Alvo do arraste com o mouse. `el` é o elemento sob o ponteiro (document.elementFromPoint) e `y` a
// altura do ponteiro. As linhas têm data-node (tópico), data-item e data-parent (item) e as trilhas,
// data-track. Devolve { over, at } (at: 'before' ou 'after' da linha; 'into' quando um item cai sobre
// outro tópico), com `node` no caso de item sobre item, ou { track } quando um tópico cai numa trilha.
// Sem alvo válido: null (soltar ali não faz nada).
export function dropTarget(queue, what, el, y) {
  if (!el?.closest) return null
  const half = (row) => {
    const r = row.getBoundingClientRect()
    return y > r.top + r.height / 2 ? 'after' : 'before'
  }
  const pill = el.closest('[data-track]')
  if (pill) {
    const node = what.kind === 'node' ? queue.nodes.find((n) => n.id === what.id) : null
    return node && node.section_id !== pill.dataset.track ? { track: pill.dataset.track } : null
  }
  if (what.kind === 'node') {
    const row = el.closest('[data-node]')
    return row ? { over: row.dataset.node, at: half(row) } : null
  }
  const itemRow = el.closest('[data-item]')
  if (itemRow) {
    const node = itemRow.dataset.parent
    if (node !== what.nodeId && what.single) return null
    return { over: itemRow.dataset.item, at: half(itemRow), node }
  }
  const nodeRow = el.closest('[data-node]')
  if (!nodeRow || nodeRow.dataset.node === what.nodeId || what.single) return null
  return { over: nodeRow.dataset.node, at: 'into' }
}

// Setas, Home e End no modo de teclado. Outra tecla: null.
export function keyTarget(index, key, size) {
  if (key === 'ArrowUp') return Math.max(0, index - 1)
  if (key === 'ArrowDown') return Math.min(size - 1, index + 1)
  if (key === 'Home') return 0
  if (key === 'End') return size - 1
  return null
}

// Um clique em `target` foi fora da alça do que está pego pelo teclado? (Sem alça na tela, sim.)
export function outsideHandle(handle, target) {
  return !handle?.contains(target)
}

// ---------------------------------------------------------------- fila local

export function nodeIndex(queue, nodeId) {
  return queue.nodes.findIndex((n) => n.id === nodeId)
}

export function moveNodeLocal(queue, nodeId, index) {
  return { ...queue, nodes: moveInList(queue.nodes, nodeIndex(queue, nodeId), index) }
}

// O item vai para a posição `index` do tópico `nodeId` (null: fim). O índice conta sem o próprio item.
export function moveItemLocal(queue, itemId, nodeId, index = null) {
  const from = queue.nodes.find((n) => n.items.some((i) => i.id === itemId))
  if (!from || !queue.nodes.some((n) => n.id === nodeId)) return queue
  const item = from.items.find((i) => i.id === itemId)
  return {
    ...queue,
    nodes: queue.nodes.map((n) => {
      if (n.id !== from.id && n.id !== nodeId) return n
      const items = n.items.filter((i) => i.id !== itemId)
      if (n.id === nodeId) items.splice(index === null ? items.length : Math.min(index, items.length), 0, item)
      return { ...n, items }
    }),
  }
}

// O tópico muda de trilha; a posição na fila não muda.
export function moveTrackLocal(queue, nodeId, sectionId) {
  return { ...queue, nodes: queue.nodes.map((n) => (n.id === nodeId ? { ...n, section_id: sectionId } : n)) }
}

export function renameTopicLocal(queue, nodeId, title) {
  return { ...queue, nodes: queue.nodes.map((n) => (n.id === nodeId ? { ...n, title } : n)) }
}

export function removeTopicLocal(queue, nodeId) {
  return { ...queue, nodes: queue.nodes.filter((n) => n.id !== nodeId) }
}

// O que a tela mostra durante a mudança. Teclado (kbd): a fila já aparece na ordem que vai ficar.
// Mouse (drag): as linhas não andam debaixo do ponteiro; só os números (places) mostram a ordem nova.
export function preview(queue, kbd, drag) {
  if (!queue) return { view: queue, places: null }
  let view = queue
  if (kbd?.kind === 'node') view = moveNodeLocal(queue, kbd.id, kbd.index)
  if (kbd?.kind === 'item') view = moveItemLocal(queue, kbd.id, kbd.nodeId, kbd.index)
  if (drag?.kind !== 'node' || !drag.over) return { view, places: null }
  const to = dropIndex(nodeIndex(queue, drag.id), nodeIndex(queue, drag.over), drag.at === 'after')
  return { view, places: new Map(moveNodeLocal(queue, drag.id, to).nodes.map((n, i) => [n.id, i + 1])) }
}

// A linha está pega pelo teclado ou pelo mouse?
export function isPicked(kbd, drag, kind, id) {
  return (kbd?.kind === kind && kbd.id === id) || (drag?.kind === kind && drag.id === id)
}

// Marca de soltar na linha do tópico: antes ou depois (tópico arrastado) ou dentro (item arrastado).
export function nodeDrop(drag, id) {
  if (!drag || drag.track || drag.over !== id) return null
  return drag.kind === 'node' || drag.at === 'into' ? drag.at : null
}

// Marca de soltar na linha do item: antes ou depois de outro item.
export function itemDrop(drag, id) {
  return drag?.kind === 'item' && drag.at !== 'into' && drag.over === id ? drag.at : null
}

// O tópico tem algum item com sessão aberta? (Não sai; a posição e a trilha mudam normalmente.)
export function nodeLocked(node) {
  return node.items.some((i) => i.locked)
}

// ---------------------------------------------------------------- menus e folhas

// "Mover para outro tópico": todos os tópicos na ordem da fila; o atual vem marcado e não é escolhível.
export function itemTargets(queue, itemId) {
  return queue.nodes.map((n, i) => ({
    id: n.id, title: n.title, place: i + 1, section_id: n.section_id,
    current: n.items.some((it) => it.id === itemId),
  }))
}

// Por que o item não pode ir para outro tópico ('' se pode).
export function itemMoveBlock(queue, itemId) {
  const node = queue.nodes.find((n) => n.items.some((i) => i.id === itemId))
  if (!node) return ''
  if (node.items.find((i) => i.id === itemId).locked) return ITEM_LOCKED_MOVE
  if (node.items.length === 1) return 'É o único item do tópico. Adicione outro item antes de mover este.'
  if (queue.nodes.length < 2) return 'Não há outro tópico na fila.'
  return ''
}

/** Texto do alto da tela. No celular não há arrastar: a ordem muda pelas setas (B23). */
export function introText(phone) {
  const how = phone ? 'Use as setas para mudar a ordem' : 'Arraste para mudar a ordem'
  return `Os tópicos na ordem de estudo, com os itens de cada um. ${how}; mude nomes, horas e links. Cada mudança é salva na hora.`
}

// "Trilha 1 · 2º da fila · 3 itens · 8 h" (página do tópico no celular).
export function placeText(queue, node) {
  const section = queue.sections.find((s) => s.id === node.section_id)
  const place = nodeIndex(queue, node.id) + 1
  return [section?.title, `${place}º da fila`, nodeSizeText(node)].filter(Boolean).join(' · ')
}

// O tópico da fila no formato do diálogo de remover do Editar roadmap (removeDialog de content.js).
export function topicRemoveShape(node) {
  const touched = node.items.filter((i) => i.studied_min > 0 || i.status !== 'pending')
  return {
    id: node.id,
    title: node.title,
    items: node.items.length,
    with_progress: touched.length,
    studied_min: node.items.reduce((a, i) => a + i.studied_min, 0),
  }
}

// ---------------------------------------------------------------- leitor de tela (aria-live)

export function pickText(title, place, size) {
  return `${title} pego, na posição ${place} de ${size}. Use as setas para mover, Espaço para soltar e Esc para cancelar.`
}

export function overText(title, place, size) {
  return `${title}: posição ${place} de ${size}.`
}

export function dropText(title, place, size) {
  return `${title} solto na posição ${place} de ${size}. Salvando a ordem.`
}

export function cancelText(title, place) {
  return `Movimento cancelado. ${title} continua na posição ${place}.`
}

// ---------------------------------------------------------------- previsão depois de salvar

function lower(text) {
  return text.charAt(0).toLowerCase() + text.slice(1)
}

// Painel "Como vai ficar" depois de mudar a ordem. `before` e `now` vêm de finishText.
export function orderSavedView(before, now, phone = false) {
  if (!before || before === now) {
    return { title: '', change: `Ordem salva. A previsão de término continua ${lower(now)}.`, note: '' }
  }
  return {
    title: '✓ Ordem salva · Previsão de término',
    change: `${before} antes, ${lower(now)}`,
    note: phone
      ? 'A agenda dos próximos dias mudou com a ordem nova.'
      : 'A agenda dos próximos dias foi refeita com a ordem nova.',
  }
}
