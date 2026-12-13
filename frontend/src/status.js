// Círculo do item (mapa e card "Estudo de hoje"): marca como feito ou desfaz. Desfazer volta ao
// status de antes do "feito" (ex.: em andamento), guardado enquanto a página está aberta. Sem esse
// registro (item já estava feito ao abrir a página), volta a pendente.
const beforeDone = new Map()

export function toggleStatus(item, memory = beforeDone) {
  if (item.status !== 'done') {
    memory.set(item.id, item.status)
    return 'done'
  }
  const before = memory.get(item.id)
  memory.delete(item.id)
  return before || 'pending'
}
