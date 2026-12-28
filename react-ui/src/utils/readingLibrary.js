import { useMemo, useSyncExternalStore } from 'react'

const LIBRARY = 'siabao.reading.library'
const HISTORY = 'siabao.reading.history'
const SETTINGS = 'siabao.reading.settings'
const CHANGED = 'siabao:reading-changed'
const temporary = new Map()

// 存储被禁用或写满时，当前标签页仍可使用这些功能。
function read(key) {
  if (temporary.has(key)) return temporary.get(key)
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function parse(raw) {
  try {
    const data = JSON.parse(raw)
    if (data && typeof data === 'object' && !Array.isArray(data)) return data
  } catch {
    // 旧记录损坏时按空记录处理。
  }
  return {}
}

function write(key, value) {
  const raw = value == null ? null : JSON.stringify(value)
  let persisted = true
  try {
    if (raw == null) localStorage.removeItem(key)
    else localStorage.setItem(key, raw)
    temporary.delete(key)
  } catch {
    temporary.set(key, raw)
    persisted = false
  }
  if (key === LIBRARY) window.dispatchEvent(new Event(CHANGED))
  return persisted
}

function subscribe(notify) {
  window.addEventListener('storage', notify)
  window.addEventListener(CHANGED, notify)
  return () => {
    window.removeEventListener('storage', notify)
    window.removeEventListener(CHANGED, notify)
  }
}

const librarySnapshot = () => read(LIBRARY)

function parseLibrary(raw) {
  const { favorites, readLater } = parse(raw)
  const ids = (items) => new Set(Array.isArray(items) ? items.map(String) : [])
  return { favorites: ids(favorites), readLater: ids(readLater) }
}

export function useReadingLibrary() {
  const raw = useSyncExternalStore(subscribe, librarySnapshot)
  return useMemo(() => parseLibrary(raw), [raw])
}

export function toggleReadingItem(collection, articleId) {
  const library = parseLibrary(librarySnapshot())
  const items = library[collection]
  const id = String(articleId)
  if (items.has(id)) items.delete(id)
  else items.add(id)
  return write(LIBRARY, { favorites: [...library.favorites], readLater: [...library.readLater] })
}

export const clearReadingLibrary = () => write(LIBRARY, null)
export const clearReadingHistory = () => write(HISTORY, null)
export const readSettings = () => parse(read(SETTINGS))
export const saveSettings = (settings) => write(SETTINGS, settings)

export function readPosition(id) {
  const position = parse(read(HISTORY))[id]
  return Number.isFinite(position?.fraction) && position.fraction > 0 && position.fraction < 1
    ? position
    : null
}

export function savePosition(id, position) {
  const history = parse(read(HISTORY))
  if (position) history[id] = position
  else delete history[id]
  return write(HISTORY, history)
}
