import { useLayoutEffect, useRef, useState } from 'react'

// 复用全站的 page-reveal。占位内容延后出现，切换时不占空间、不影响锚点定位。
export default function PageTransition({ loading, fallback, className, children }) {
  const placeholder = useRef(null)
  const [leaving, setLeaving] = useState(loading)
  if (loading && !leaving) setLeaving(true)

  useLayoutEffect(() => {
    if (loading || !leaving) return
    const node = placeholder.current
    const opacity = Number(getComputedStyle(node).opacity)
    const motion = opacity && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
      ? node.animate?.([{ opacity }, { opacity: 0 }], { duration: 140, easing: 'ease-out', fill: 'forwards' })
      : null
    if (!motion) {
      node.hidden = true
      const frame = requestAnimationFrame(() => setLeaving(false))
      return () => {
        cancelAnimationFrame(frame)
        node.hidden = false
      }
    }
    motion.onfinish = () => setLeaving(false)
    return () => {
      motion.onfinish = null
      motion.cancel()
    }
  }, [loading, leaving])

  return (
    <>
      {leaving && (
        <div className="page-placeholder" ref={placeholder} inert={!loading} aria-hidden={!loading}>
          {fallback}
        </div>
      )}
      {!loading && <div className={`page-reveal ${className}`}>{children}</div>}
    </>
  )
}
