import { useLayoutEffect, useRef } from 'react'
import './SelectionIndicator.css'

// 根据当前选中的按钮或链接定位，兼容列表换行及横向滚动。
export default function SelectionIndicator({ active }) {
  const ref = useRef(null)
  useLayoutEffect(() => {
    const marker = ref.current
    const group = marker.parentElement
    const target = group.querySelector(
      ':scope > button:is([aria-current="true"], [aria-pressed="true"]), :scope > a[aria-current="page"]'
    )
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
    // 前面的选项换行或计数变长时，选中项可能只改变位置。
    group.querySelectorAll(':scope > :is(button, a)').forEach(item => observer.observe(item))
    return () => observer.disconnect()
  }, [active])
  return <span ref={ref} className="selection-indicator" aria-hidden="true" hidden={active == null} />
}
