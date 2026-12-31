import { useLayoutEffect, useRef } from 'react'
import './SelectionIndicator.css'

// 以同一容器内选中按钮的实际尺寸定位，兼容列表换行及横向滚动。
export default function SelectionIndicator({ active }) {
  const ref = useRef(null)
  useLayoutEffect(() => {
    const marker = ref.current
    const group = marker.parentElement
    const target = group.querySelector(':scope > button:is([aria-current="true"], [aria-pressed="true"])')
    if (!target) return

    const align = () => {
      const { offsetLeft: x, offsetTop: y, offsetWidth: width, offsetHeight: height } = target
      marker.style.transform = `translate(${x}px, ${y}px)`
      marker.style.width = width + 'px'
      marker.style.height = height + 'px'
    }
    align()
    // 只移动横向列表，避免 scrollIntoView 连带滚动后台主区域。
    if (group.scrollWidth > group.clientWidth) {
      const left = target.offsetLeft
      const minScroll = left + target.offsetWidth - group.clientWidth
      group.scrollLeft = Math.min(left, Math.max(minScroll, group.scrollLeft))
    }
    if (!window.ResizeObserver) return
    const observer = new ResizeObserver(align)
    observer.observe(group)
    // 前面的按钮换行或计数变长时，选中按钮可能只改变位置。
    group.querySelectorAll(':scope > button').forEach(button => observer.observe(button))
    return () => observer.disconnect()
  }, [active])
  return <span ref={ref} className="selection-indicator" aria-hidden="true" />
}
