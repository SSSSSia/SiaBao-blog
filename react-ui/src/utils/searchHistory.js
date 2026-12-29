const KEY = 'siabao-recent-searches'
const MAX = 6

export function recentSearches() {
  try {
    const items = JSON.parse(window.localStorage.getItem(KEY))
    return Array.isArray(items)
      ? items.filter(item => typeof item === 'string' && item.trim()).slice(0, MAX)
      : []
  } catch {
    return []
  }
}

export function rememberSearch(value) {
  const term = value.trim()
  if (!term || term.length > 150) return
  const others = recentSearches().filter(item => item.toLowerCase() !== term.toLowerCase())
  try {
    window.localStorage.setItem(KEY, JSON.stringify([term, ...others].slice(0, MAX)))
  } catch { /* 禁用存储时搜索仍然可用 */ }
}

export function clearSearches() {
  try {
    window.localStorage.removeItem(KEY)
  } catch { /* 未授权存储 */ }
}

export function articleMatchPath({ id, public_path: path, match_heading_index: section }) {
  const anchor = Number.isInteger(section) && section >= 0 ? '#section-' + section : ''
  return (path || '/articles/' + encodeURIComponent(id)) + anchor
}
