import { useLayoutEffect, useRef } from 'react'
import { useLocation, useNavigationType } from 'react-router-dom'

// 每条浏览历史各自记位置，同一 URL 多次进入也不会互相覆盖。禁用存储时仍可返回。
const positions = new Map()

export default function useListPosition(ready) {
  const { key, pathname, search } = useLocation()
  const action = useNavigationType()
  const beforeReset = useRef(null)
  useLayoutEffect(() => {
    if (!ready) return
    const entry = key + pathname + search
    if (action === 'POP' && positions.has(entry)) {
      window.scrollTo({ top: positions.get(entry), left: 0, behavior: 'instant' })
    }
    return () => {
      positions.delete(entry)
      positions.set(entry, beforeReset.current ?? window.scrollY)
      beforeReset.current = null
      if (positions.size > 50) positions.delete(positions.keys().next().value)
    }
  }, [ready, key, pathname, search, action])

  // 切换筛选或翻页会先回到顶部，旧路由清理时仍需记录操作前的阅读位置。
  return function resetPosition() {
    beforeReset.current = window.scrollY
    if (window.scrollY > 0) window.scrollTo({ top: 0, left: 0, behavior: 'instant' })
  }
}
