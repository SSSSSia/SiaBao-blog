import { useLayoutEffect, useRef } from 'react'

// 按条件而非数组引用触发。等待新结果时记住最后一次已显示的条件，首屏交给页面淡入。
export default function useResultTransition(key, ready = true, view = 0) {
  const target = useRef(null)
  const previous = useRef(null)
  useLayoutEffect(() => {
    if (!ready || !target.current) return
    const last = previous.current
    previous.current = { key, view }
    if (!last || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
    const direction = Math.sign(view - last.view)
    if (!direction && last.key === key) return
    const motion = target.current.animate?.([
      { transform: direction ? `translateX(${direction * 12}px)` : 'translateY(7px)', opacity: direction ? .72 : .32 },
      { transform: direction ? 'translateX(0)' : 'translateY(0)', opacity: 1 },
    ], { duration: direction ? 220 : 210, easing: 'cubic-bezier(.22, .8, .25, 1)' })
    return () => motion?.cancel()
  }, [key, ready, view])
  return target
}
