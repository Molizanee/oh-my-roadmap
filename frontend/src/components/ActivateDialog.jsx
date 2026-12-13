import { useEffect, useRef } from 'react'
import { pausedNote } from '../roadmaps.js'

function PauseIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"
      strokeLinecap="round" aria-hidden="true">
      <circle cx="12" cy="12" r="10" />
      <path d="M10 9v6M14 9v6" />
    </svg>
  )
}

function ShieldIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
      <path d="m9 12 2 2 4-4" />
    </svg>
  )
}

// Diálogo "Tornar ativo" (MOL-92): da lista (roadmap pausado) ou logo depois de "Gerar timeline".
// `current` é o roadmap ativo de agora, que fica pausado.
export default function ActivateDialog({ target, current, source, busy, error, onConfirm, onCancel }) {
  const created = source === 'created'
  const confirmRef = useRef(null)
  useEffect(() => {
    confirmRef.current?.focus()
    const onKey = (e) => e.key === 'Escape' && onCancel()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onCancel])

  return (
    <div className="overlay center ad-overlay">
      <div className="ad" role="dialog" aria-modal="true" aria-labelledby="ad-title">
        <p className="caption-upper">{created ? 'Timeline gerada' : 'Roadmap pausado'} · {target.title}</p>
        <h2 className="ad-title" id="ad-title">Tornar este o roadmap ativo?</h2>
        <p className="ad-text">
          O roadmap ativo abre na tela principal e é dele que sai o Estudo de hoje. Só um fica ativo por vez.
        </p>
        <ul className="ad-box">
          {current && (
            <li>
              <PauseIcon />
              <div>
                <p className="ad-row-title">{current.title} fica pausado</p>
                <p className="ad-row-text">{pausedNote(current)}</p>
              </div>
            </li>
          )}
          <li>
            <ShieldIcon />
            <div>
              <p className="ad-row-title">Nada é apagado</p>
              <p className="ad-row-text">A sequência de dias e os shields continuam, e os dias que já passaram não mudam.</p>
            </div>
          </li>
        </ul>
        {error && <p className="rf-error" role="alert">Não troquei o roadmap ativo: {error}</p>}
        <div className="ad-actions">
          <button type="button" className="btn btn-outline" onClick={onCancel}>{created ? 'Agora não' : 'Cancelar'}</button>
          <button type="button" className="btn btn-primary" ref={confirmRef} disabled={busy} onClick={onConfirm}>
            {busy ? 'Trocando…' : 'Tornar ativo'}
          </button>
        </div>
        {created && current && (
          <p className="ad-foot">
            Com &quot;Agora não&quot;, {target.title} fica salvo e pausado em Roadmaps. {current.title} segue ativo.
          </p>
        )}
      </div>
    </div>
  )
}
