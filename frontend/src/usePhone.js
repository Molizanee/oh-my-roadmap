import { useSyncExternalStore } from 'react'
import { PHONE_QUERY, isPhone } from './mobile.js'

// true quando a tela tem até 767 px (#49). Acompanha a troca de largura (girar o aparelho, redimensionar).
function subscribe(onChange) {
  const mq = window.matchMedia?.(PHONE_QUERY)
  if (!mq) return () => {}
  mq.addEventListener('change', onChange)
  return () => mq.removeEventListener('change', onChange)
}

export default function usePhone() {
  return useSyncExternalStore(subscribe, () => isPhone(window), () => false)
}
