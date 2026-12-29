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
  if (key === LIBRARY || key === HISTORY) window.dispatchEvent(new Event(CHANGED))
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

const historySnapshot = () => read(HISTORY)

// 兼容只有 fraction 的旧进度。仅记录 ID 和位置，标题等信息始终以公开接口为准。
function parseHistory(raw) {
  const entries = new Map()
  for (const [id, value] of Object.entries(parse(raw))) {
    const completed = value?.completed === true
    const fraction = completed ? 1 : value?.fraction
    if (completed || (Number.isFinite(fraction) && fraction > 0 && fraction < 1)) {
      const updatedAt = Number.isFinite(value.updatedAt) ? value.updatedAt : 0
      entries.set(id, { fraction, completed, updatedAt })
    }
  }
  return entries
}

export function useReadingHistory() {
  const raw = useSyncExternalStore(subscribe, historySnapshot)
  return useMemo(() => parseHistory(raw), [raw])
}

export function readPosition(id) {
  const position = parseHistory(historySnapshot()).get(String(id))
  return position && !position.completed ? position : null
}

export function savePosition(id, position) {
  const history = parse(read(HISTORY))
  // 已读文章再次滚动不重置完成标记，需手动取消已读。
  if (history[id]?.completed && position) return true
  if (position) history[id] = { ...position, updatedAt: Date.now() }
  else delete history[id]
  return write(HISTORY, history)
}

export function setArticleRead(id, completed) {
  return savePosition(id, completed ? { completed: true, fraction: 1 } : null)
}

export function recentReading(articles, history) {
  let recent = null
  let latest = -1
  for (const item of articles) {
    const position = history.get(String(item.id))
    if (position && !position.completed && position.updatedAt > latest) {
      recent = item
      latest = position.updatedAt
    }
  }
  return recent
}

export function seriesProgress({ articles }, history) {
  const unread = articles.filter(article => !history.get(String(article.id))?.completed)
  const total = articles.length
  const read = total - unread.length
  return {
    read, total,
    percent: total ? Math.round(read * 100 / total) : 0,
    next: recentReading(unread, history) || unread[0] || null,
  }
}
