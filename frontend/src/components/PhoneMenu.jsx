import { useEffect } from 'react'

// Menu do topo no celular (#49, Paper a47D): os mesmos destinos do topo do computador, em linhas de 52 px.
// "Importar roadmap" vem depois de "Editar roadmap" e funciona. O fundo escurecido e o Esc fecham o menu.
function MenuIcon({ open }) {
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5"
      strokeLinecap="round" aria-hidden="true">
      {open ? <path d="M5 5l10 10M15 5L5 15" /> : <path d="M3 6h14M3 10h14M3 14h14" />}
    </svg>
  )
}

function Chevron() {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5 3l4 4-4 4" />
    </svg>
  )
}

export function MenuButton({ open, onToggle }) {
  return (
    <button type="button" className="nav-menu-btn" aria-expanded={open} aria-controls="nav-menu"
      aria-label={open ? 'Fechar menu' : 'Abrir menu'} onClick={onToggle}>
      <MenuIcon open={open} />
    </button>
  )
}

export default function PhoneMenu({ values, onList, disabled, onClose, onEdit, onImport, onCreate }) {
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const run = (action) => () => {
    onClose()
    action()
  }
  return (
    <>
      <button type="button" className="nav-backdrop" aria-label="Fechar menu" tabIndex={-1} onClick={onClose} />
      <nav id="nav-menu" className="nav-menu" aria-label="Menu">
        <a className="nav-menu-row" href="#roadmaps" aria-current={onList ? 'page' : undefined} onClick={onClose}>
          <span>Roadmaps</span><span className="nav-menu-value">{values.roadmaps}</span>
        </a>
        <a className="nav-menu-row" href="#hoje" onClick={onClose}>
          <span>Hoje</span><span className="nav-menu-value">{values.today}</span>
        </a>
        <a className="nav-menu-row" href="#top" onClick={onClose}>
          <span>Progresso</span><span className="nav-menu-value">{values.progress}</span>
        </a>
        <button type="button" className="nav-menu-row" disabled={disabled} onClick={run(onEdit)}>
          <span>Editar roadmap</span><Chevron />
        </button>
        <button type="button" className="nav-menu-row" disabled={disabled} onClick={run(onImport)}>
          <span>Importar roadmap</span><Chevron />
        </button>
        <button type="button" className="btn btn-primary nav-menu-new" disabled={disabled} onClick={run(onCreate)}>
          Novo roadmap
        </button>
      </nav>
    </>
  )
}
