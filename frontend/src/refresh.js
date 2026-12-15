// #56: a aba que volta a ficar visível (ou ganha o foco) busca de novo os números da tela principal,
// para mostrar uma sessão gravada em outra aba. Funções puras, testadas em tests/refresh.test.js.

// Foco e visibilidade costumam chegar juntos na mesma volta: dentro deste intervalo vale uma busca só.
export const RETURN_GAP_MS = 1000

/**
 * Devolve o tratador dos eventos `focus` e `visibilitychange`. Aba escondida não busca nada; uma busca
 * em andamento ou uma que começou há menos de `gapMs` segura a próxima. Erro da busca não sai daqui:
 * a próxima volta tenta de novo. Devolve true quando começou uma busca.
 */
export function createReturnRefresh({ refresh, isHidden, now = Date.now, gapMs = RETURN_GAP_MS }) {
  let running = false
  let last = -Infinity
  return function onReturn() {
    if (isHidden()) return false
    const at = now()
    if (running || at - last < gapMs) return false
    running = true
    last = at
    Promise.resolve()
      .then(refresh)
      .catch(() => {})
      .finally(() => {
        running = false
      })
    return true
  }
}

/**
 * O que a volta para a aba busca: card Hoje e números do topo (roadmap, summary, streak, plano) e a
 * agenda. Só leituras (GET) e só os estados da tela principal: o timer não entra, então a volta não para,
 * não reinicia e não muda a sessão em andamento. Com "Editar roadmap" ou "Novo roadmap" aberto
 * (`overlayOpen()`), o plano fica como está: a tela de edição confere com ele se mudou em outra aba.
 */
export function returnGroups({ api, set, overlayOpen, agendaTo }) {
  return [
    {
      load: () => Promise.all([api.roadmap(), api.summary(), api.streak(), overlayOpen() ? null : api.plan()]),
      apply: ([r, s, st, p]) => {
        set.roadmap(r)
        set.summary(s)
        set.streak(st)
        if (p && !overlayOpen()) set.plan(p)
        set.error('')
      },
    },
    {
      load: () => api.agenda(agendaTo()),
      apply: (a) => {
        set.agenda(a)
        set.agendaError('')
      },
    },
  ]
}

/**
 * Busca cada grupo e aplica só o que chegou inteiro. Grupo que falha deixa os números de antes na tela,
 * sem erro novo. `groups`: [{ load: () => Promise, apply: (valor) => void }].
 */
export async function refreshQuietly(groups) {
  await Promise.all(groups.map(async ({ load, apply }) => {
    let value
    try {
      value = await load()
    } catch {
      return
    }
    apply(value)
  }))
}
