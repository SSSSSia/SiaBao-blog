import { useLayoutEffect, useState, useSyncExternalStore } from 'react'

const KEY = 'siabao-theme'
const CHANGE = 'siabao-theme-change'
const normalize = value => ['light', 'dark'].includes(value) ? value : 'system'
let preference = 'system'
try {
  preference = normalize(window.localStorage.getItem(KEY))
} catch { /* 隐私模式仍可在本次会话中切换 */ }

function setPreference(value) {
  preference = normalize(value)
  try {
    window.localStorage.setItem(KEY, preference)
  } catch { /* 仅保存内存偏好 */ }
  window.dispatchEvent(new Event(CHANGE))
}

function subscribe(notify) {
  const sync = (event) => {
    if (event.key === KEY || event.key === null) {
      preference = normalize(event.newValue)
      notify()
    }
  }
  window.addEventListener(CHANGE, notify)
  window.addEventListener('storage', sync)
  return () => {
    window.removeEventListener(CHANGE, notify)
    window.removeEventListener('storage', sync)
  }
}

export function useTheme() {
  const selected = useSyncExternalStore(subscribe, () => preference)
  const [media] = useState(() => window.matchMedia?.('(prefers-color-scheme: dark)'))
  const isDark = useSyncExternalStore(
    notify => {
      media?.addEventListener?.('change', notify)
      return () => media?.removeEventListener?.('change', notify)
    },
    () => !!media?.matches,
  )
  const theme = selected === 'system' ? (isDark ? 'dark' : 'light') : selected
  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme
  }, [theme])
  return { preference: selected, theme, setPreference }
}
