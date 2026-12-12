async function request(path, options = {}) {
  const res = await fetch(`/api${path}`, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  })
  if (!res.ok) {
    const body = await res.json().catch(() => ({}))
    throw new Error(body.detail ? JSON.stringify(body.detail) : `Erro ${res.status}`)
  }
  return res.status === 204 ? null : res.json()
}

export const api = {
  roadmap: () => request('/roadmap'),
  summary: () => request('/summary'),
  calendar: () => request('/calendar'),
  sessions: (day) => request(`/sessions?day=${day}`),
  setStatus: (itemId, status) =>
    request(`/items/${itemId}/status`, { method: 'PUT', body: JSON.stringify({ status }) }),
  addSession: (payload) => request('/sessions', { method: 'POST', body: JSON.stringify(payload) }),
  deleteSession: (id) => request(`/sessions/${id}`, { method: 'DELETE' }),
  saveSettings: (payload) => request('/settings', { method: 'PUT', body: JSON.stringify(payload) }),
}

export function fmtMin(min) {
  const m = Math.round(min || 0)
  if (m < 60) return `${m}min`
  const h = Math.floor(m / 60)
  const r = m % 60
  return r ? `${h}h${String(r).padStart(2, '0')}` : `${h}h`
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
