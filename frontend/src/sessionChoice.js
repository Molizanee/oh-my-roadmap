// Duração da sessão do timer (#50), sem React, para testar com node --test.
// - Padrão do roadmap: escolhido em "Editar roadmap" (e no "Novo roadmap"), 25, 45, 60, 90 ou um valor livre
//   de 5 a 180 min. Vale para as próximas sessões.
// - Antes de começar: "Sessão de N min" muda só a próxima sessão, sem mudar o padrão. A escolha fica no
//   localStorage até a sessão começar, então recarregar a página não perde a duração.
// - A sessão nunca passa do que falta no item.

export const PRESETS = [25, 45, 60, 90]
export const FREE_MIN = 5
export const FREE_MAX = 180
export const DEFAULT_MIN = 45
export const CHOICE_KEY = 'omr.session-choice.v1'

const DIGITS_RE = /^\d{1,4}$/

export function rangeText(max = FREE_MAX) {
  return `Use um valor de ${FREE_MIN} a ${max} min.`
}

/**
 * Valor livre ("Outro"): só minutos inteiros, de 5 a `max`. Devolve { minutes } ou { error } (em português).
 * Texto com vírgula, ponto, sinal ou letra não passa: nada de arredondar o que a pessoa digitou.
 */
export function parseMinutes(text, max = FREE_MAX) {
  const raw = String(text ?? '').trim()
  const n = DIGITS_RE.test(raw) ? Number(raw) : Number.NaN
  if (!Number.isInteger(n) || n < FREE_MIN || n > max) return { error: rangeText(max) }
  return { minutes: n }
}

export function validDefault(min) {
  return Number.isInteger(min) && min >= FREE_MIN && min <= FREE_MAX
}

// ------------------------------------------------------------------ padrão do roadmap ("Editar roadmap")

/** Estado do bloco "Duração da sessão" a partir do padrão salvo: um dos botões ou "Outro" com o número. */
export function defaultChoice(min) {
  const value = validDefault(min) ? min : DEFAULT_MIN
  return PRESETS.includes(value) ? { choice: String(value), other: '' } : { choice: 'other', other: String(value) }
}

/** Minutos do bloco "Duração da sessão", ou { error } quando "Outro" não é um valor de 5 a 180. */
export function chosenDefault({ choice, other }) {
  return choice === 'other' ? parseMinutes(other) : { minutes: Number(choice) }
}

// ------------------------------------------------------------------ antes de começar ("Sessão de N min")

/**
 * Opções da escolha antes de começar, para um item com `left` min por fazer e o padrão `def` do roadmap.
 * - `max`: o maior valor possível nesta sessão (o que falta no item, no máximo 180);
 * - `fixed`: faltam menos de 5 min no item; não há escolha, a sessão é o que falta;
 * - `rows`: os botões 25, 45, 60, 90 e o padrão (se for outro valor), com "padrão" no padrão. Os maiores
 *   que o que falta ficam desligados, e "N min · o que falta" vem primeiro.
 */
export function sessionOptions(def, left) {
  const base = validDefault(def) ? def : DEFAULT_MIN
  const max = Number.isFinite(left) ? Math.max(0, Math.min(FREE_MAX, Math.floor(left))) : FREE_MAX
  if (max < FREE_MIN) return { max, fixed: max, rows: [] }
  const values = [...new Set([...PRESETS, base])].sort((a, b) => a - b)
  const rows = values.map((m) => ({ minutes: m, label: `${m} min`, isDefault: m === base, disabled: m > max }))
  if (rows.some((r) => r.disabled) && !values.includes(max)) {
    rows.unshift({ minutes: max, label: `${max} min · o que falta`, isDefault: false, disabled: false })
  }
  return { max, fixed: null, rows }
}

/** Minutos que a sessão vai ter: a escolha (ou o padrão), sem passar do que falta no item. */
export function effectiveMinutes(chosen, def, left) {
  const { max, fixed } = sessionOptions(def, left)
  if (fixed !== null) return fixed
  const base = validDefault(def) ? def : DEFAULT_MIN
  const want = Number.isInteger(chosen) && chosen >= FREE_MIN ? chosen : base
  return Math.min(want, max)
}

/** Texto do botão: "Sessão de 45 min". */
export function triggerText(minutes) {
  return `Sessão de ${minutes} min`
}

/** Rodapé da escolha: "Vale só para esta sessão. O padrão continua 45 min." */
export function footerText(def) {
  return `Vale só para esta sessão. O padrão continua ${validDefault(def) ? def : DEFAULT_MIN} min.`
}

// ------------------------------------------------------------------ escolha salva até começar

/** Escolha salva para este item, ou null. Dado inválido, de outro item ou maior que 180 vira null. */
export function loadChoice(storage, itemId) {
  try {
    const raw = storage.getItem(CHOICE_KEY)
    const saved = raw ? JSON.parse(raw) : null
    if (!saved || typeof saved !== 'object' || saved.itemId !== itemId) return null
    return validDefault(saved.minutes) ? saved.minutes : null
  } catch {
    return null
  }
}

export function saveChoice(storage, itemId, minutes) {
  try {
    if (typeof itemId === 'string' && validDefault(minutes)) {
      storage.setItem(CHOICE_KEY, JSON.stringify({ itemId, minutes }))
    }
  } catch {
    // Sem localStorage: a escolha vale só enquanto a página está aberta.
  }
}

/** A sessão começou: a próxima volta para o padrão do roadmap. */
export function clearChoice(storage) {
  try {
    storage.removeItem(CHOICE_KEY)
  } catch {
    // Sem localStorage: não há o que limpar.
  }
}
