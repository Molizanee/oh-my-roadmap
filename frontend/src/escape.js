// Esc fecha só o que está por cima (#51, B20): a pergunta, depois o formulário ou o menu, depois a tela.
// Segurar Esc conta como uma vez só.
export function escapeStack() {
  const open = []
  const onKey = (e) => {
    if (e.key !== 'Escape') return
    e.stopPropagation()
    if (!e.repeat) open.at(-1).close()
  }
  return {
    /** Abre uma camada por cima das outras e devolve como tirá-la da pilha. `target`: a janela. */
    enter(close, target) {
      const layer = { close }
      if (!open.length) target.addEventListener('keydown', onKey, true)
      open.push(layer)
      return () => {
        open.splice(open.indexOf(layer), 1)
        if (!open.length) target.removeEventListener('keydown', onKey, true)
      }
    },
  }
}
