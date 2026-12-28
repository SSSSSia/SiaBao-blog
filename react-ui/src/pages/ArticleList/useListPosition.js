import { useLayoutEffect } from 'react'
import { useLocation, useNavigationType } from 'react-router-dom'

// 每条浏览历史各自记位置，同一 URL 多次进入也不会互相覆盖。禁用存储时仍可返回。
const positions = new Map()

export default function useListPosition(ready) {
  const { key, pathname, search } = useLocation()
  const action = useNavigationType()
  useLayoutEffect(() => {
    if (!ready) return
    const entry = key + pathname + search
    if (action === 'POP' && positions.has(entry)) {
      window.scrollTo({ top: positions.get(entry), left: 0, behavior: 'instant' })
    }
    return () => {
      positions.delete(entry)
      positions.set(entry, window.scrollY)
      if (positions.size > 50) positions.delete(positions.keys().next().value)
    }
  }, [ready, key, pathname, search, action])
}
