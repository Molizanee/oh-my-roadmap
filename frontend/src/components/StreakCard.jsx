import { fmtDate, weekday } from '../api.js'

// Card de sequência do Paper (Roadmap horizontal › Cabeçalho do roadmap › Streak).
const LETTER = { dom: 'D', seg: 'S', ter: 'T', qua: 'Q', qui: 'Q', sex: 'S', 'sáb': 'S' }
const STATUS_TEXT = {
  met: 'meta batida',
  missed: 'meta não batida',
  protected: 'protegido por um shield',
  off: 'Off',
  outside: 'fora do plano',
  pending: 'meta ainda não batida',
  future: 'ainda não chegou',
}

function Flame() {
  return (
    <svg className="streak-flame" width="50" height="60" viewBox="0 0 40 48" aria-hidden="true">
      <path d="M20 3C22 11 32 15 32 28C32 37 26.6 45 20 45C12.8 45 8 39 8 30.5C8 22.5 13.5 19.5 15 12C18 15.5 18.6 19 18.4 22.5C21.6 18.5 21.6 10.5 20 3Z"
        fill="var(--color-orb-peach)" stroke="var(--color-ink)" strokeWidth="1.5" strokeLinejoin="round" />
      <path d="M20 45C16.4 45 14 41.8 14 38.4C14 34.4 17.2 32.4 18.4 28.6C20.6 31.6 26 33.6 26 38.4C26 41.8 23.6 45 20 45Z"
        fill="var(--color-surface)" stroke="var(--color-ink)" strokeWidth="1.5" strokeLinejoin="round" />
    </svg>
  )
}

function Shield({ size = 14, fill = 'var(--color-orb-peach)', stroke = 'var(--color-ink)' }) {
  return (
    <svg width={size} height={(size * 16) / 14} viewBox="0 0 10 12" aria-hidden="true">
      <path d="M5 0.8L9 2.4V5.6C9 8.3 7.3 10.2 5 11.2C2.7 10.2 1 8.3 1 5.6V2.4L5 0.8Z"
        fill={fill} stroke={stroke} strokeWidth="0.9" strokeLinejoin="round" />
    </svg>
  )
}

function shieldText(n) {
  if (n === 0) return 'Nenhum shield guardado'
  return n === 1 ? '1 shield guardado' : `${n} shields guardados`
}

function todayText(s) {
  if (s.today_status === 'outside') return 'Hoje: fora do plano'
  if (s.today_status === 'off') return 'Hoje: dia Off, sem meta'
  return `Hoje: ${s.today_studied_min} de ${s.today_goal_min} min`
}

// #49, celular: embaixo do número fica "Hoje: X de Y min"; a regra do shield, o texto das regras e a
// legenda ficam fora (o CSS esconde .streak-rules e .streak-legend).
export default function StreakCard({ streak: s, totalStudiedMin, phone = false }) {
  const week = s.days.slice(-7)
  const every = s.shield_every || 3
  return (
    <article className="card streak-card" aria-label="Sequência">
      <Flame />
      <div className="streak-numbers">
        <p className="streak-count">
          <span className="streak-value">{s.current}</span>
          <span className="streak-unit">{s.current === 1 ? 'dia seguido' : 'dias seguidos'}</span>
        </p>
        <p className="streak-studied">{phone ? todayText(s) : `${totalStudiedMin.toLocaleString('pt-BR')} min estudados`}</p>
        <p className={`streak-shields${s.shields ? '' : ' none'}`}>
          <Shield fill={s.shields ? 'var(--color-orb-peach)' : 'none'} stroke={s.shields ? 'var(--color-ink)' : 'var(--color-muted)'} />
          {shieldText(s.shields)}
        </p>
        <div className="streak-next" title={phone ? undefined : 'Cada 3 metas batidas, seguidas ou não, dão 1 shield'}>
          <span className="streak-next-bars" aria-hidden="true">
            {Array.from({ length: every }, (_, i) => <span key={i} className={i < s.progress_to_next ? 'on' : ''} />)}
          </span>
          <span>{s.progress_to_next} de {every} metas</span>
        </div>
      </div>
      <div className="streak-week">
        <ol className="streak-days" aria-label="Últimos 7 dias">
          {week.map((d) => {
            const isToday = d.date === s.today
            const label = `${weekday(d.date)} ${fmtDate(d.date)}${isToday ? ' (hoje)' : ''}: ${STATUS_TEXT[d.status] || d.status}`
            return (
              <li key={d.date} className={`streak-day${isToday ? ' today' : ''}`} title={label} aria-label={label}>
                <span className="streak-day-letter" aria-hidden="true">{LETTER[weekday(d.date)]}</span>
                <span className={`streak-dot ${d.status}`} aria-hidden="true">
                  {d.status === 'protected' && <Shield size={10} fill="var(--color-surface)" stroke="var(--color-surface)" />}
                </span>
              </li>
            )
          })}
        </ol>
        <p className="streak-rules">
          {todayText(s)}
          <br /><span className="muted">Conta só com a meta batida.</span>
          <br /><span className="muted">Off não quebra. Shield cobre</span>
          <br /><span className="muted">1 dia sem estudo.</span>
        </p>
        <ul className="streak-legend">
          <li><span className="streak-dot mini met" aria-hidden="true" />Meta batida</li>
          <li><span className="streak-dot mini missed" aria-hidden="true" />Não batida</li>
          <li><span className="streak-dot mini off" aria-hidden="true" />Off</li>
        </ul>
      </div>
    </article>
  )
}
