import { useRef } from 'react'
import { FREE_MAX, FREE_MIN, PRESETS } from '../sessionChoice.js'
import './SessionLengthField.css'

const CHOICES = [...PRESETS.map((m) => [String(m), `${m} min`]), ['other', 'Outro']]

// "Duração da sessão" em "Editar roadmap" e "Novo roadmap" (#50, Paper "Duração padrão em Editar roadmap"):
// 25, 45, 60, 90 ou um valor livre de 5 a 180 min. Vale para as próximas sessões deste roadmap.
export default function SessionLengthField({ choice, other, error, onChoice, onOther }) {
  const otherRef = useRef(null)
  const pick = (value) => {
    onChoice(value)
    if (value === 'other') requestAnimationFrame(() => otherRef.current?.focus())
  }
  return (
    <div className="rf-section">
      <div className="rf-section-head">
        <h2 className="caption-upper" id="rf-sessao-titulo">Duração da sessão</h2>
        <span className="caption muted">Quanto tempo o timer conta em cada sessão deste roadmap.</span>
      </div>
      <div className="sl-choices" role="radiogroup" aria-labelledby="rf-sessao-titulo">
        {CHOICES.map(([value, label]) => (
          <label key={value} className={`sl-pill${choice === value ? ' checked' : ''}`}>
            <input type="radio" name="rf-sessao" value={value} checked={choice === value} onChange={() => pick(value)} />
            {label}
          </label>
        ))}
      </div>
      {choice === 'other' && (
        <div className="sl-other">
          {/* label: o toque na borda ou no "min" também abre o campo (B22) */}
          <label className={`sl-field${error ? ' invalid' : ''}`} htmlFor="rf-sessao-outro">
            <input ref={otherRef} id="rf-sessao-outro" className="sl-input" type="text" inputMode="numeric" pattern="[0-9]*"
              maxLength={4} value={other} aria-label="Duração da sessão, em minutos" aria-invalid={Boolean(error)}
              aria-describedby="rf-sessao-dica" onChange={(e) => onOther(e.target.value)} />
            <span className="sl-suffix" aria-hidden="true">min</span>
          </label>
          <p id="rf-sessao-dica" className={error ? 'rf-error' : 'caption muted sl-hint'}>
            {error || `De ${FREE_MIN} a ${FREE_MAX} min.`}
          </p>
        </div>
      )}
      <p className="caption muted">Vale para as próximas sessões. Uma sessão nunca passa do que falta no item.</p>
    </div>
  )
}
