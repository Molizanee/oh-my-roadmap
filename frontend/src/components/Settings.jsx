import { useState } from 'react'
import { api } from '../api.js'

export default function Settings({ summary, onSaved }) {
  const [study, setStudy] = useState(summary.settings.goal_study_min / 60)
  const [work, setWork] = useState(summary.settings.goal_work_min / 60)
  const [msg, setMsg] = useState('')

  const save = async (e) => {
    e.preventDefault()
    try {
      await api.saveSettings({
        goal_study_min: Math.round(Number(study) * 60),
        goal_work_min: Math.round(Number(work) * 60),
      })
      setMsg('Metas salvas.')
      onSaved()
    } catch (err) {
      setMsg(err.message)
    }
  }

  return (
    <section className="band" id="metas">
      <div className="container">
        <span className="caption-upper">Metas</span>
        <h2 className="display-lg">Como funciona a meta diária</h2>
        <div className="grid-2">
          <div className="card feature">
            <p className="title-md">Todos os dias, de domingo a domingo</p>
            <ul className="materials">
              <li><strong>Férias do trabalho, semana 1</strong> (15 a 21/12 e 15 a 21/01): estudo o dia todo, meta x.</li>
              <li><strong>Férias do trabalho, semana 2</strong> (22 a 29/12 e 22 a 29/01): viagem, off total.</li>
              <li><strong>Demais dias</strong>: dia de trabalho, meta y.</li>
              <li>As férias da faculdade vão de 11/12 até 14/02/2027, a semana depois do Carnaval.</li>
            </ul>
          </div>
          <form className="card feature" onSubmit={save}>
            <label className="field">
              <span className="caption">Meta x: dias de férias do trabalho (horas)</span>
              <input className="input" type="number" min="0" max="24" step="0.5" value={study} onChange={(e) => setStudy(e.target.value)} />
            </label>
            <label className="field">
              <span className="caption">Meta y: dias normais de trabalho (horas)</span>
              <input className="input" type="number" min="0" max="24" step="0.5" value={work} onChange={(e) => setWork(e.target.value)} />
            </label>
            <div className="hero-ctas">
              <button className="btn btn-primary">Salvar metas</button>
              {msg && <span className="caption muted">{msg}</span>}
            </div>
          </form>
        </div>
      </div>
    </section>
  )
}
