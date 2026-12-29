import { useEffect, useRef } from 'react'
import { useLocation } from 'react-router-dom'

const detail = /^\/(articles|posts)\/[^/]+$/
const page = /^\/(about|articles|search|series|projects|explore|(category|tag|series)\/[^/]+)?$/

export function allowActivity() {
  return navigator.doNotTrack !== '1' && !navigator.globalPrivacyControl
}

export function recordActivity(data) {
  if (!allowActivity()) return
  fetch('/api/articles/activity', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    keepalive: true,
    body: JSON.stringify(data),
  }).catch(() => {}) // 网络异常不干扰正常阅读
}

export default function usePublicActivity() {
  const path = useLocation().pathname.replace(/\/+$/, '') || '/'
  const previous = useRef('')
  useEffect(() => {
    const source = previous.current
    if (source === path) return
    previous.current = path
    // 正文在成功加载时由已有的浏览量接口计数。
    if (page.test(path)) recordActivity({ kind: 'page' })
    else if (detail.test(source) && detail.test(path)) {
      recordActivity({ kind: 'jump', source, target: path })
    }
  }, [path])
}
