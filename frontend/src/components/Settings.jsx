import { useEffect, useState } from 'react'
import { api, fmtDate, fmtHours, fmtMin } from '../api.js'

const CLASSES = [
  ['weekday', 'Seg a sex'],
  ['saturday', 'Sábado'],
  ['sunday', 'Domingo'],
]
// Ordem da tela: do dia com menos estudo para o com mais. Off fica por último, sem meta.
const KIND_ORDER = ['work_college', 'work_only', 'work_vacation', 'off']

function initialGoals(plan) {
  const out = {}
  for (const t of plan.day_types) if (t.goals) out[t.id] = { ...t.goals }
  return out
}

export default function Settings({ plan, onSaved }) {
  const [goals, setGoals] = useState(() => initialGoals(plan))
  const [msg, setMsg] = useState('')
  const [saving, setSaving] = useState(false)

  useEffect(() => setGoals(initialGoals(plan)), [plan])

  const types = [...plan.day_types].sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind))
  const setGoal = (typeId, cls, value) =>
    setGoals((g) => ({ ...g, [typeId]: { ...g[typeId], [cls]: Number(value) } }))

  const save = async (e) => {
    e.preventDefault()
    setSaving(true)
    setMsg('')
    try {
      const changed = types.filter(
        (t) => t.goals && CLASSES.some(([c]) => goals[t.id][c] !== t.goals[c]),
      )
      // allSettled: espera todas as gravações antes de recarregar, para a grade mostrar o que ficou no banco.
      const results = await Promise.allSettled(changed.map((t) => api.saveGoal(t.id, goals[t.id])))
      const failed = results.find((r) => r.status === 'rejected')
      if (failed) throw failed.reason
      setMsg(changed.length ? 'Metas salvas. Os dias que já passaram continuam com a meta antiga.' : 'Nada mudou.')
      onSaved()
    } catch (err) {
      setMsg(`${err.message} A grade mostra as metas que ficaram salvas.`)
      onSaved()
    } finally {
      setSaving(false)
    }
  }

  const hours = Math.round(plan.totals.total_min / 60)

  return (
    <section className="band" id="metas">
      <div className="container">
        <span className="caption-upper">Metas</span>
        <h2 className="display-lg">Meta diária por tipo de dia</h2>
        <div className="grid-2">
          <div className="card feature">
            <p className="title-md">
              Plano de {fmtDate(plan.start_date, true)} a {fmtDate(plan.end_date, true)}
            </p>
            <ul className="materials">
              <li>Cada dia tem um tipo. Sem período marcado, vale o tipo padrão do plano.</li>
              <li>Quando dois períodos se cruzam, vence o mais específico: Off, depois férias do trabalho, depois trabalho sem faculdade.</li>
              <li>A meta muda conforme o dia: de segunda a sexta, sábado ou domingo.</li>
              <li>Total do plano com estas metas: <strong>{fmtHours(hours)}</strong> em {plan.totals.study_days} dias de estudo e {plan.totals.off_days} dias Off.</li>
            </ul>
          </div>
          <form className="card feature" onSubmit={save}>
            <table className="goal-grid">
              <thead>
                <tr>
                  <th scope="col"><span className="caption">Tipo de dia</span></th>
                  {CLASSES.map(([c, label]) => (
                    <th scope="col" key={c}><span className="caption">{label}</span></th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {types.map((t) => (
                  <tr key={t.id}>
                    <th scope="row">{t.name}</th>
                    {t.goals ? (
                      CLASSES.map(([c, label]) => (
                        <td key={c}>
                          <select
                            className="input"
                            aria-label={`${t.name}, ${label}`}
                            value={goals[t.id]?.[c] ?? t.goals[c]}
                            onChange={(e) => setGoal(t.id, c, e.target.value)}
                          >
                            {plan.goal_options.map((m) => (
                              <option key={m} value={m}>{fmtMin(m)}</option>
                            ))}
                          </select>
                        </td>
                      ))
                    ) : (
                      <td colSpan={CLASSES.length} className="muted">Sem meta</td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="hero-ctas">
              <button type="submit" className="btn btn-primary" disabled={saving}>Salvar metas</button>
              {msg && <span className="caption muted">{msg}</span>}
            </div>
          </form>
        </div>
      </div>
    </section>
  )
}
