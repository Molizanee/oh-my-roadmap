import { fmtDate, fmtMin } from '../api.js'

export default function Hero({ summary: s, onLog }) {
  const todayPct = s.today_goal_min ? Math.min(100, (s.today_studied_min / s.today_goal_min) * 100) : 100
  const itemsPct = s.items_total ? Math.round((s.items_done / s.items_total) * 100) : 0
  const fits = s.projected_finish && s.projected_finish <= s.plan_end

  return (
    <section className="hero">
      <div className="orb orb-mint" aria-hidden />
      <div className="orb orb-lavender" aria-hidden />
      <div className="orb orb-peach" aria-hidden />
      <div className="container hero-inner">
        <span className="caption-upper">Férias da faculdade · 11/12 → {fmtDate(s.plan_end)}</span>
        <h1 className="display-xl">Roadmap para um 10x AI Engineer</h1>
        <p className="body-lead">{s.objective}. SWE, Data Engineering e AI em uma linha só, com meta diária de domingo a domingo.</p>
        <div className="hero-ctas">
          <button className="btn btn-primary" onClick={onLog}>Registrar estudo de hoje</button>
          <a className="btn btn-outline" href="#roadmap">Ver o roadmap</a>
        </div>

        <div className="stats">
          <article className="card stat">
            <span className="caption-upper">Hoje · {fmtDate(s.today)}</span>
            <p className="stat-value">
              {fmtMin(s.today_studied_min)} <span className="muted">/ {s.today_goal_min ? fmtMin(s.today_goal_min) : 'off'}</span>
            </p>
            <div className="bar"><span style={{ width: `${todayPct}%` }} /></div>
            <p className="caption muted">{s.today_label}</p>
          </article>
          <article className="card stat">
            <span className="caption-upper">Progresso</span>
            <p className="stat-value">{itemsPct}%</p>
            <div className="bar"><span style={{ width: `${itemsPct}%` }} /></div>
            <p className="caption muted">{s.items_done} de {s.items_total} tópicos · {fmtMin(s.total_studied_min)} estudadas</p>
          </article>
          <article className="card stat">
            <span className="caption-upper">Sequência</span>
            <p className="stat-value">{s.streak_days} <span className="muted">{s.streak_days === 1 ? 'dia' : 'dias'}</span></p>
            <p className="caption muted">Dias seguidos batendo a meta. Dias de viagem não quebram a sequência.</p>
          </article>
          <article className="card stat">
            <span className="caption-upper">Previsão de término</span>
            <p className="stat-value">{s.projected_finish ? fmtDate(s.projected_finish, true) : '—'}</p>
            <p className={`caption ${fits ? 'ok' : 'muted'}`}>
              Faltam ~{s.hours_left}h estimadas. Até {fmtDate(s.plan_end)} cabem {s.plan_capacity_hours}h de meta.
            </p>
          </article>
        </div>
      </div>
    </section>
  )
}
