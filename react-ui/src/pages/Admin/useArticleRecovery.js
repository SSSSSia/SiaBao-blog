import { useCallback, useEffect, useRef, useState } from 'react'
import { generateTempArticleId } from '../../utils/image'

const prefix = 'siabao.editor.v1.'
const fields = ['title', 'content', 'tags', 'category', 'excerpt', 'publishedAt']

function readCopies(scope, ownKey) {
  const result = []
  try {
    for (const key of Object.keys(localStorage)) {
      if (!key.startsWith(scope) || key === ownKey) continue
      try {
        const row = JSON.parse(localStorage.getItem(key))
        if (!Number.isFinite(row?.at) || !fields.every(name => typeof row.form?.[name] === 'string')) continue
        result.push({ ...row, key })
      } catch { /* 损坏的一份不能阻挡其他草稿。 */ }
    }
  } catch { /* 写入时再提示浏览器存储不可用。 */ }
  return result.sort((a, b) => b.at - a.at)
}

// 每个编辑窗口独占一份草稿，刷新和多标签不会争用同一把键。
export function useArticleRecovery({ id, form, dirty, version, tempId }) {
  const scope = prefix + (id ? 'post:' + id : 'new') + '.'
  const [ownKey] = useState(() => scope + generateTempArticleId())
  const [copies, setCopies] = useState(() => readCopies(scope, ownKey))
  const [notice, setNotice] = useState('')
  const [otherTab, setOtherTab] = useState(false)
  const pending = useRef(null)
  const persistActive = useRef(null)
  const restored = useRef(null)
  const refresh = useCallback(() => setCopies(readCopies(scope, ownKey)), [scope, ownKey])

  useEffect(() => {
    const changed = event => {
      if (event.key?.startsWith(scope)) {
        // 其他窗口保存恢复的副本时，原窗口可能仍在编辑，不能让它失去恢复点。
        if (event.key === ownKey && event.newValue === null) persistActive.current?.()
        setOtherTab(true)
        refresh()
      }
    }
    const flush = () => pending.current?.()
    const onHide = () => { if (document.hidden) flush() }
    window.addEventListener('storage', changed)
    window.addEventListener('pagehide', flush)
    document.addEventListener('visibilitychange', onHide)
    return () => {
      flush()
      window.removeEventListener('storage', changed)
      window.removeEventListener('pagehide', flush)
      document.removeEventListener('visibilitychange', onHide)
    }
  }, [scope, ownKey, refresh])

  useEffect(() => {
    if (!dirty) {
      pending.current = null
      persistActive.current = null
      try { localStorage.removeItem(ownKey) } catch { /* 浏览器已禁用存储。 */ }
      return
    }
    pending.current = () => {
      const at = Date.now()
      try {
        localStorage.setItem(ownKey, JSON.stringify({ form, version, tempId, at }))
        setNotice('已在本机保存 · ' + new Date(at).toLocaleTimeString('zh-CN'))
        pending.current = null
      } catch {
        setNotice('本机存储不可用，请手动保存或复制正文')
      }
    }
    persistActive.current = pending.current
    const timer = window.setTimeout(() => pending.current?.(), 700)
    return () => window.clearTimeout(timer)
  }, [ownKey, form, version, tempId, dirty])

  const remove = copy => {
    try {
      // 不删除另一个窗口已经更新的副本。
      if (JSON.parse(localStorage.getItem(copy.key))?.at === copy.at) localStorage.removeItem(copy.key)
    } catch { setNotice('无法清理本机草稿') }
    refresh()
  }
  const saved = () => {
    pending.current = null
    persistActive.current = null
    try { localStorage.removeItem(ownKey) } catch { /* 保留未清理副本。 */ }
    if (restored.current) remove(restored.current)
    restored.current = null
    setNotice('')
  }
  const restoring = copy => {
    // 恢复前保留当前尚未提交的输入，让本次恢复也可撤销。
    if (dirty) {
      try {
        localStorage.setItem(scope + generateTempArticleId(), JSON.stringify({ form, version, tempId, at: Date.now() }))
        refresh()
      } catch {
        setNotice('本机空间不足，请先手动保存当前修改')
        return false
      }
    }
    restored.current = copy?.key ? copy : null
    return true
  }
  return { copies, otherTab, notice, saved, restoring, remove }
}
