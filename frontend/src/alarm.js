// Alarme do fim da sessão (MOL-87): bipes pelo Web Audio e notificação do navegador.
// O navegador só toca som depois de um clique na página, então unlockAudio() roda no clique de
// "Começar sessão". Depois de recarregar, o som volta a funcionar no primeiro clique na tela.

let ctx = null

export function unlockAudio() {
  const AudioCtx = globalThis.AudioContext || globalThis.webkitAudioContext
  if (!AudioCtx) return
  try {
    ctx = ctx || new AudioCtx()
    if (ctx.state === 'suspended') ctx.resume().catch(() => null)
  } catch {
    ctx = null
  }
}

function beep(at) {
  const osc = ctx.createOscillator()
  const gain = ctx.createGain()
  osc.type = 'sine'
  osc.frequency.value = 880
  gain.gain.setValueAtTime(0.0001, at)
  gain.gain.exponentialRampToValueAtTime(0.25, at + 0.02)
  gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.35)
  osc.connect(gain).connect(ctx.destination)
  osc.start(at)
  osc.stop(at + 0.4)
}

const RING_SECONDS = 60

/** Toca dois bipes por segundo por até 1 min. Devolve a função que silencia. */
export function startAlarm() {
  if (!ctx) return () => undefined
  let stopped = false
  let rounds = 0
  const ring = () => {
    if (stopped || rounds >= RING_SECONDS) return
    rounds += 1
    const t = ctx.currentTime + 0.05
    beep(t)
    beep(t + 0.45)
  }
  ring()
  const id = setInterval(ring, 1000)
  return () => {
    stopped = true
    clearInterval(id)
  }
}

/** Notificação do sistema. Só com permissão dada; em qualquer erro, fica só o som e a tela. */
export function notify(title, body) {
  try {
    if (globalThis.Notification?.permission !== 'granted') return
    const n = new globalThis.Notification(title, { body, tag: 'omr-session' })
    n.onclick = () => {
      globalThis.focus?.()
      n.close()
    }
  } catch {
    // Alguns navegadores (Android) só aceitam notificação por service worker: fica só o som e a tela.
  }
}
