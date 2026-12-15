async function request(path, options = {}) {
  const res = await fetch(`/api${path}`, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  })
  if (!res.ok) {
    const body = await res.json().catch(() => ({}))
    const err = new Error(body.detail ? JSON.stringify(body.detail) : `Erro ${res.status}`)
    // O status e o detail ficam no erro: o 409 dos materiais traz as trilhas como estão no servidor.
    err.status = res.status
    err.detail = body.detail
    throw err
  }
  return res.status === 204 ? null : res.json()
}

export const api = {
  roadmap: () => request('/roadmap'),
  summary: (signal) => request('/summary', { signal }),
  streak: (days = 7) => request(`/streak?days=${days}`),
  days: (from, to) => request(`/days?${new URLSearchParams({ from, to })}`),
  sessions: (day) => request(`/sessions?day=${day}`),
  // De hoje (data do servidor) até `to`.
  agenda: (to) => request(`/agenda?${new URLSearchParams({ to })}`),
  // Dias de `from` a `to` (timeline, MOL-90): a janela visível, que pode estar no passado.
  agendaRange: (from, to) => request(`/agenda?${new URLSearchParams({ from, to })}`),
  setStatus: (itemId, status) =>
    request(`/items/${itemId}/status`, { method: 'PUT', body: JSON.stringify({ status }) }),
  addSession: (payload) => request('/sessions', { method: 'POST', body: JSON.stringify(payload) }),
  deleteSession: (id) => request(`/sessions/${id}`, { method: 'DELETE' }),
  // #57: sessão do timer em andamento (começou, pausou, retomou) e fim dela. Ver timer.openSessionCalls.
  openSession: (body) => request('/open-session', { method: 'PUT', body: JSON.stringify(body) }),
  closeSession: (startedAt) =>
    request(`/open-session?${new URLSearchParams({ started_at: startedAt })}`, { method: 'DELETE' }),
  plan: () => request('/plan'),
  saveGoal: (dayTypeId, goals) =>
    request(`/day-types/${encodeURIComponent(dayTypeId)}/goal`, { method: 'PUT', body: JSON.stringify(goals) }),
  periods: () => request('/periods'),
  addPeriod: (payload) => request('/periods', { method: 'POST', body: JSON.stringify(payload) }),
  updatePeriod: (id, payload) =>
    request(`/periods/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(payload) }),
  deletePeriod: (id) => request(`/periods/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  // Tela "Editar roadmap" (MOL-91). "Salvar": nome, datas, metas, horários e períodos numa transação só.
  saveRoadmapEdit: (payload) => request('/plan/edit', { method: 'PUT', body: JSON.stringify(payload) }),
  previewPlan: (payload, signal) =>
    request('/plan/preview', { method: 'POST', body: JSON.stringify(payload), signal }),
  // Vários roadmaps (MOL-92): lista, criar (nasce pausado) e trocar o ativo.
  roadmaps: () => request('/roadmaps'),
  createRoadmap: (payload) => request('/roadmaps', { method: 'POST', body: JSON.stringify(payload) }),
  previewNewRoadmap: (payload, signal) =>
    request('/roadmaps/preview', { method: 'POST', body: JSON.stringify(payload), signal }),
  setActiveRoadmap: (roadmapId) =>
    request('/roadmaps/active', { method: 'PUT', body: JSON.stringify({ roadmap_id: roadmapId }) }),
  // Trilhas, tópicos e materiais do roadmap ativo (MOL-92 PR C). Cada rota devolve as trilhas como ficaram.
  sections: () => request('/sections'),
  addSection: (title) => request('/sections', { method: 'POST', body: JSON.stringify({ title }) }),
  renameSection: (id, title) => request(`/sections/${enc(id)}`, { method: 'PUT', body: JSON.stringify({ title }) }),
  deleteSection: (id) => request(`/sections/${enc(id)}`, { method: 'DELETE' }),
  orderSections: (ids) => request('/sections/order', { method: 'PUT', body: JSON.stringify({ ids }) }),
  orderNodes: (sectionId, ids) =>
    request(`/sections/${enc(sectionId)}/nodes/order`, { method: 'PUT', body: JSON.stringify({ ids }) }),
  // `expected` é a lista que a tela tinha: se outra aba gravou antes, o servidor responde 409.
  saveMaterials: (sectionId, materials, expected) =>
    request(`/sections/${enc(sectionId)}/materials`, { method: 'PUT', body: JSON.stringify({ materials, expected }) }),
  // Troca a trilha de um material numa transação só (sai da origem e entra no destino juntos).
  moveMaterial: (payload) => request('/materials/move', { method: 'PUT', body: JSON.stringify(payload) }),
  addNode: (sectionId, title, signal) =>
    request('/nodes', { method: 'POST', body: JSON.stringify({ section_id: sectionId, title }), signal }),
  editNode: (id, payload, signal) =>
    request(`/nodes/${enc(id)}`, { method: 'PUT', body: JSON.stringify(payload), signal }),
  deleteNode: (id, signal) => request(`/nodes/${enc(id)}`, { method: 'DELETE', signal }),
  // Conteúdo e ordem (#51): a fila de estudo com os itens. Cada rota devolve a fila como ficou.
  // `signal`: a tela desiste do pedido depois de um tempo (queue.limited).
  queue: (signal) => request('/queue', { signal }),
  addItem: (payload, signal) => request('/items', { method: 'POST', body: JSON.stringify(payload), signal }),
  editItem: (id, payload, signal) =>
    request(`/items/${enc(id)}`, { method: 'PUT', body: JSON.stringify(payload), signal }),
  // `confirm`: item com tempo estudado só sai depois do diálogo (sem ele, o servidor responde 409).
  deleteItem: (id, confirm = false, signal = undefined) =>
    request(`/items/${enc(id)}${confirm ? '?confirm=true' : ''}`, { method: 'DELETE', signal }),
  // Ordem (#51, PR 2): o tópico vai para a posição `index` da fila; o item, para a posição `index` do
  // tópico `node_id` (sem índice: fim do tópico). Item com sessão aberta não se move (409).
  moveNode: (id, index, signal) =>
    request(`/nodes/${enc(id)}/position`, { method: 'PUT', body: JSON.stringify({ index }), signal }),
  moveItem: (id, nodeId, index = null, signal = undefined) =>
    request(`/items/${enc(id)}/position`, {
      method: 'PUT', body: JSON.stringify(index === null ? { node_id: nodeId } : { node_id: nodeId, index }), signal,
    }),
  // Importar roadmap (#47). parse e preview só leem; o apply grava no roadmap ativo numa transação.
  importParse: (payload) => request('/import/parse', { method: 'POST', body: JSON.stringify(payload) }),
  importPreview: (payload) => request('/import/preview', { method: 'POST', body: JSON.stringify(payload) }),
  importApply: (payload) => request('/import/apply', { method: 'POST', body: JSON.stringify(payload) }),
}

function enc(id) {
  return encodeURIComponent(id)
}

export function fmtMin(min) {
  const m = Math.round(min || 0)
  if (m < 60) return `${m}min`
  const h = Math.floor(m / 60)
  const r = m % 60
  return r ? `${h}h${String(r).padStart(2, '0')}` : `${h}h`
}

const HOURS = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 })

// Horas decimais no padrão pt-BR: 229.2 -> "229,2 h", 3 -> "3 h".
export function fmtHours(hours) {
  return `${HOURS.format(hours || 0)} h`
}

export function fmtDate(iso, withYear = false) {
  if (!iso) return '—'
  const [y, m, d] = iso.split('-')
  return withYear ? `${d}/${m}/${y}` : `${d}/${m}`
}

const WEEKDAYS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb']
export function weekday(iso) {
  const [y, m, d] = iso.split('-').map(Number)
  return WEEKDAYS[new Date(y, m - 1, d).getDay()]
}

export const STATUS_LABEL = {
  pending: 'Pendente',
  in_progress: 'Estudando',
  done: 'Concluído',
  skipped: 'Pular',
}
