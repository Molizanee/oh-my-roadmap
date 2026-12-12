import { useEffect, useRef } from 'react'
import { fmtDate, fmtMin, weekday } from '../api.js'

export default function CalendarStrip({ calendar, onPickDay }) {
  const ref = useRef(null)

  useEffect(() => {
    // Centraliza o dia de hoje ao abrir.
    const el = ref.current?.querySelector('.day.today')
    if (el) ref.current.scrollLeft = el.offsetLeft - ref.current.clientWidth / 2 + el.clientWidth / 2
  }, [calendar])

  return (
    <section className="band" id="calendario">
      <div className="container">
        <span className="caption-upper">Calendário</span>
        <h2 className="display-lg">Meta de cada dia</h2>
        <div className="legend caption">
          <span><i className="sw sw-study" /> Férias do trabalho: estudo o dia todo</span>
          <span><i className="sw sw-off" /> Viagem (off)</span>
          <span><i className="sw sw-work" /> Dia de trabalho</span>
          <span><i className="sw sw-met" /> Meta batida</span>
        </div>
      </div>
      <div className="calendar-scroll" ref={ref}>
        <div className="calendar-row">
          {calendar.days.map((d) => {
            const pct = d.goal_min ? Math.min(100, (d.studied_min / d.goal_min) * 100) : 0
            const met = d.goal_min > 0 && d.studied_min >= d.goal_min
            const past = d.day < calendar.today
            return (
              <button
                key={d.day}
                className={`day day-${d.kind} ${d.day === calendar.today ? 'today' : ''} ${past ? 'past' : ''} ${met ? 'met' : ''} ${d.day > calendar.end ? 'after' : ''}`}
                onClick={() => onPickDay(d.day)}
                title={`${d.label} · meta ${d.goal_min ? fmtMin(d.goal_min) : 'off'} · estudado ${fmtMin(d.studied_min)}`}
              >
                <span className="day-wd">{weekday(d.day)}</span>
                <span className="day-date">{fmtDate(d.day)}</span>
                <span className="day-meter"><span style={{ height: `${pct}%` }} /></span>
                <span className="day-goal">
                  {met ? '✓' : d.goal_min ? fmtMin(d.goal_min) : 'off'}
                </span>
              </button>
            )
          })}
        </div>
      </div>
    </section>
  )
}
