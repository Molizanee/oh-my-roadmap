import { useEffect, useMemo, useState } from 'react'
import { api, fmtDate } from '../api.js'
import {
  chunkRanges, clampWeek, dayCenterPct, dayNumber, goalLabel, initialWeek, monthMarks, offMarks, pct, planLength,
  planRangeLabel, planStatus, segments, shortDate, weekdayShort, windowDates, windowLabel, windowSegments,
  windowWeeks, WINDOW_WEEKS,
} from '../timeline.js'
import './Timeline.css'

const OFF_LANE_PX = 18 // altura de uma linha de rótulos Off, a mesma do .tl-under no CSS

// Timeline da tela principal (MOL-89, artboard "Roadmap horizontal, semanas"): faixa do plano completo,
// semanas, dias, tipo do dia e meta do dia. As trilhas com os itens entram no MOL-90.
export default function Timeline({ plan }) {
  const [days, setDays] = useState(null)
  const [error, setError] = useState('')
  const [week, setWeek] = useState(() => initialWeek(plan))

  const { start_date: start, end_date: end } = plan
  useEffect(() => {
    let alive = true
    Promise.all(chunkRanges(start, end).map(([from, to]) => api.days(from, to)))
      .then((parts) => {
        if (!alive) return
        setDays(parts.flat())
        setError('')
      })
      .catch((e) => {
        if (alive) setError(e.message)
      })
    return () => {
      alive = false
    }
  }, [plan, start, end])

  useEffect(() => {
    setWeek((w) => clampWeek(plan, w))
  }, [plan])

  const segs = useMemo(() => (days ? segments(days) : []), [days])
  const byDate = useMemo(() => new Map((days || []).map((d) => [d.date, d])), [days])
  const status = planStatus(plan)
  const dates = windowDates(plan, week)
  const weeks = windowWeeks(plan, week)
  const winSegs = windowSegments(segs, dates)
  const total = planLength(plan)
  const today = plan.today
  const todayIn = status.state === 'active'
  const lastWeek = clampWeek(plan, Infinity)
  const offs = offMarks(segs, total)
  const offLanes = offs.some((m) => m.lane > 0) ? 2 : 1

  return (
    <section className="timeline" aria-label="Timeline do plano">
      <div className="container">
        {status.state === 'before' && (
          <p className="tl-notice">
            O plano ainda não começou. A primeira semana começa em {fmtDate(plan.start_date, true)}.
          </p>
        )}
        {status.state === 'after' && (
          <p className="tl-notice">O plano terminou em {fmtDate(plan.end_date, true)}.</p>
        )}

        <div className="tl-head">
          <div className="tl-head-title">
            <span className="caption-upper">Plano completo</span>
            <span className="caption muted">{planRangeLabel(plan)}</span>
          </div>
          <div className="tl-controls">
            <button type="button" className="btn-icon" aria-label="Semana anterior"
              disabled={week === 0} onClick={() => setWeek((w) => clampWeek(plan, w - 1))}>‹</button>
            <button type="button" className="btn btn-outline tl-today"
              onClick={() => setWeek(initialWeek(plan))}>Hoje</button>
            <button type="button" className="btn-icon" aria-label="Próxima semana"
              disabled={week >= lastWeek} onClick={() => setWeek((w) => clampWeek(plan, w + 1))}>›</button>
          </div>
        </div>

        {error && <p className="error-banner">Não consegui carregar os dias do plano: {error}</p>}

        <div className="tl-plan">
          <div className="tl-months" aria-hidden="true">
            {monthMarks(plan).map((m) => (
              <span key={m.date} style={{ left: `${m.left}%` }}>{m.label}</span>
            ))}
          </div>
          <div className="tl-bar">
            {segs.map((s) => (
              <span
                key={s.from}
                className={`tl-seg tl-${s.kind}`}
                style={{ left: `${(s.index / total) * 100}%`, width: `${(s.days / total) * 100}%` }}
                title={`${s.label}: ${shortDate(s.from)} a ${shortDate(s.to)}`}
              />
            ))}
            <span
              className="tl-window"
              style={{ left: `${pct(plan, dates[0])}%`, width: `${Math.min((WINDOW_WEEKS * 7) / total, 1) * 100}%` }}
              aria-hidden="true"
            />
            {todayIn && <span className="tl-now" style={{ left: `${dayCenterPct(plan, today)}%` }} aria-hidden="true" />}
          </div>
          <div className="tl-under caption muted" style={{ height: `${offLanes * OFF_LANE_PX}px` }}>
            {offs.map((m) => (
              <span key={m.key} title={m.text}
                style={{ left: `${m.left}%`, top: `${m.lane * OFF_LANE_PX}px`, maxWidth: `${m.maxWidth}%` }}>
                {m.text}
              </span>
            ))}
          </div>
          <p className="caption muted tl-window-label">Janela visível: {windowLabel(plan, week)}</p>
        </div>

        <div className="tl-grid">
          <div className="tl-row tl-weeks">
            <span className="tl-row-label caption-upper">Semana</span>
            {weeks.map((w) => (
              <span key={w.number} className="tl-week" style={{ gridColumn: `span ${w.days}` }}>
                <strong>Semana {w.number}</strong> <span className="muted">{w.from === w.to ? shortDate(w.from) : `${shortDate(w.from)} a ${shortDate(w.to)}`}</span>
              </span>
            ))}
          </div>

          <div className="tl-row">
            <span className="tl-row-label caption-upper">Dia</span>
            {dates.map((iso) => {
              const d = byDate.get(iso)
              const isToday = todayIn && iso === today
              return (
                <span key={iso} className={`tl-day ${d ? '' : 'tl-out'} ${isToday ? 'tl-is-today' : ''}`}>
                  <span className="tl-wd">{d ? weekdayShort(d.weekday) : ''}</span>
                  <span className="tl-num">{dayNumber(iso)}</span>
                  {isToday && <span className="tl-today-tag">Hoje</span>}
                </span>
              )
            })}
          </div>

          <div className="tl-row">
            <span className="tl-row-label caption-upper">Tipo do dia</span>
            {winSegs.map((s) => (
              <span
                key={s.from}
                className={`tl-type tl-${s.kind}`}
               
                style={{ gridColumn: `${s.start + 2} / span ${s.span}` }}
                title={`${s.label} até ${shortDate(s.until)}`}
              >
                <span className="tl-type-name">{s.label}</span>
                {s.span > 1 && <span className="tl-type-until">até {shortDate(s.until)}</span>}
              </span>
            ))}
          </div>

          <div className="tl-row">
            <span className="tl-row-label caption-upper">Meta do dia</span>
            {dates.map((iso) => (
              <span key={iso} className={`tl-goal ${todayIn && iso === today ? 'tl-is-today' : ''}`}>
                {days ? goalLabel(byDate.get(iso)) : ''}
              </span>
            ))}
          </div>
        </div>
      </div>
    </section>
  )
}
