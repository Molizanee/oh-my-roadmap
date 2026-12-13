import { useEffect, useState } from 'react'
import { api, fmtDate, fmtMin } from '../api.js'

const PRESETS = [30, 60, 90, 120, 180, 240]

// item e initialMinutes vêm do card "Estudo de hoje" (MOL-86): a sessão fica registrada no item.
export default function SessionModal({ initialDay, today, initialNodeId, item, initialMinutes, nodes, onClose, onChanged }) {
  const [day, setDay] = useState(initialDay)
  const [minutes, setMinutes] = useState(initialMinutes || 60)
  const [nodeId, setNodeId] = useState(initialNodeId || '')
  const [note, setNote] = useState('')
  const [list, setList] = useState([])
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  const load = (d) => api.sessions(d).then(setList).catch((e) => setError(e.message))

  useEffect(() => {
    if (day) load(day)
  }, [day])

  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const save = async (e) => {
    e.preventDefault()
    setSaving(true)
    setError('')
    try {
      const itemId = item && item.node_id === nodeId ? item.id : null
      await api.addSession({ day, minutes: Number(minutes), node_id: nodeId || null, item_id: itemId, note })
      setNote('')
      await load(day)
      onChanged()
      onClose()
    } catch (err) {
      setError(err.message)
    } finally {
      setSaving(false)
    }
  }

  const remove = async (id) => {
    await api.deleteSession(id)
    await load(day)
    onChanged()
  }

  const nodeTitle = (id) => nodes.find((n) => n.id === id)?.title
  const total = list.reduce((a, s) => a + s.minutes, 0)

  return (
    <div className="overlay center" onClick={onClose}>
      <form className="modal card" onClick={(e) => e.stopPropagation()} onSubmit={save}>
        <div className="drawer-head">
          <span className="caption-upper">Registrar estudo</span>
          <button type="button" className="btn-text" onClick={onClose}>Fechar</button>
        </div>
        <h3 className="display-sm">Quanto você estudou?</h3>
        {item && <p className="caption muted">Item: {item.title}</p>}

        <label className="field">
          <span className="caption">Dia</span>
          <input className="input" type="date" value={day} max={today} onChange={(e) => setDay(e.target.value)} required />
        </label>

        <div className="field">
          <span className="caption">Tempo</span>
          <div className="pills">
            {PRESETS.map((p) => (
              <button
                type="button"
                key={p}
                className={`pill ${Number(minutes) === p ? 'active' : ''}`}
                onClick={() => setMinutes(p)}
              >
                {fmtMin(p)}
              </button>
            ))}
            <input
              className="input small"
              type="number"
              min="1"
              max="1440"
              value={minutes}
              onChange={(e) => setMinutes(e.target.value)}
              aria-label="Minutos"
              required
            />
            <span className="caption muted">min</span>
          </div>
        </div>

        <label className="field">
          <span className="caption">Tópico (opcional)</span>
          <select className="input" value={nodeId} onChange={(e) => setNodeId(e.target.value)}>
            <option value="">Sem tópico</option>
            {nodes.map((n) => <option key={n.id} value={n.id}>{n.title}</option>)}
          </select>
        </label>

        <label className="field">
          <span className="caption">Nota (opcional)</span>
          <input className="input" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} placeholder="Ex.: cap. 4 do AI Engineering" />
        </label>

        {error && <p className="error">{error}</p>}
        <button className="btn btn-primary block" disabled={saving}>{saving ? 'Salvando…' : 'Salvar'}</button>

        <div className="session-list">
          <p className="caption-upper">{fmtDate(day)} · {fmtMin(total)} no dia</p>
          {list.length === 0 && <p className="caption muted">Nada registrado neste dia.</p>}
          <ul>
            {list.map((s) => (
              <li key={s.id}>
                <span>
                  <strong>{fmtMin(s.minutes)}</strong> {nodeTitle(s.node_id) || 'Sem tópico'}
                  {s.note && <span className="muted"> · {s.note}</span>}
                </span>
                <button type="button" className="btn-text" onClick={() => remove(s.id)}>Remover</button>
              </li>
            ))}
          </ul>
        </div>
      </form>
    </div>
  )
}
