import { fmtDate, fmtHours, fmtMin } from '../api.js'
import StreakCard from './StreakCard.jsx'
import { headerCaption, progressLine } from '../timeline.js'
import { topicsCaption, topicsProgress } from '../mobile.js'
import usePhone from '../usePhone.js'

export default function Hero({ summary: s, plan, agenda, streak, onLog }) {
  const todayPct = s.today_goal_min ? Math.min(100, (s.today_studied_min / s.today_goal_min) * 100) : 100
  const itemsPct = s.items_total ? Math.round((s.items_done / s.items_total) * 100) : 0
  const fits = s.pace === 'no_ritmo'
  // #49: no celular o topo mostra só eyebrow, título e "2/7 tópicos concluídos" com a barra. Objetivo,
  // datas do plano, botões e os três cards ficam escondidos pelo CSS; a previsão aparece na lista de roadmaps.
  const phone = usePhone()
  const topics = phone ? topicsProgress(agenda) : null

  return (
    <section className="hero">
      <div className="orb orb-mint" aria-hidden />
      <div className="orb orb-lavender" aria-hidden />
      <div className="orb orb-peach" aria-hidden />
      <div className="container hero-inner">
        <div className="hero-top">
          <div className="hero-title">
            <span className="caption-upper">{plan ? headerCaption(plan) : 'Roadmap ativo'}</span>
            <h1 className="display-xl">{plan?.title || 'Roadmap'}</h1>
            {topics && (
              <div className="hero-progress">
                <p>
                  <span className="hero-progress-value">{topics.text}</span>{' '}
                  <span className="hero-progress-caption">{topicsCaption(s)}</span>
                </p>
                <div className="bar"><span style={{ width: `${topics.pct}%` }} /></div>
              </div>
            )}
            {s.objective && <p className="body-lead">{s.objective}</p>}
            <p className="caption muted hero-plan">
              Plano de {fmtDate(s.plan_start, true)} a {fmtDate(s.plan_end, true)}
              {progressLine(agenda, s) && <> · {progressLine(agenda, s)}</>}
            </p>
            <div className="hero-ctas">
              <button className="btn btn-primary" onClick={onLog}>Registrar estudo de hoje</button>
              <a className="btn btn-outline" href="#roadmap">Ver o roadmap</a>
            </div>
          </div>
          {streak && <StreakCard streak={streak} totalStudiedMin={s.total_studied_min} phone={phone} />}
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
            <p className="caption muted">{s.items_done} de {s.items_total} itens · {fmtMin(s.total_studied_min)} estudadas</p>
          </article>
          <article className="card stat">
            <span className="caption-upper">Previsão de término</span>
            <p className="stat-value">{s.projected_finish ? fmtDate(s.projected_finish, true) : '—'}</p>
            <p className={`caption ${fits ? 'ok' : 'muted'}`}>
              Faltam ~{fmtHours(s.hours_left)} estimadas. Até {fmtDate(s.plan_end)} cabem {fmtHours(s.plan_capacity_hours)} de meta.
            </p>
          </article>
        </div>
      </div>
    </section>
  )
}
