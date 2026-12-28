import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { readPosition, savePosition } from '../../utils/readingLibrary'
import { resolveSection } from './articleContent'

function topMargin() {
  return (document.querySelector('.article-detail-page > .header')?.offsetHeight || 0) + 20
}

function measure(root) {
  const { top, height } = root.getBoundingClientRect()
  const offset = topMargin()
  const start = top - offset
  const distance = Math.max(1, height - window.innerHeight + offset)
  return { start, distance, height, fraction: Math.min(1, Math.max(0, -start / distance)) }
}

function visibleSection(elements, margin) {
  let low = 0
  let high = elements.length
  while (low < high) {
    const mid = Math.floor((low + high) / 2)
    if (elements[mid].getBoundingClientRect().top <= margin) low = mid + 1
    else high = mid
  }
  return elements[low - 1]
}

export default function useReadingProgress(id, contentRef, prepared) {
  const { hash, key } = useLocation()
  const [activeHeading, setActiveHeading] = useState('')
  const [progress, setProgress] = useState(0)
  const [resume, setResume] = useState(() => hash ? null : readPosition(id))
  const pending = useRef(null)

  useLayoutEffect(() => {
    contentRef.current?.replaceChildren(prepared.fragment.cloneNode(true))
  }, [prepared, contentRef])

  // 正文挂载时就开始监听，在路由卸载移除 DOM 前保存最后一次滚动。
  useLayoutEffect(() => {
    const root = contentRef.current
    if (!root) return
    const elements = [...root.querySelectorAll('h1[id],h2[id],h3[id],h4[id],h5[id],h6[id]')]
    let frame
    let timer
    let moved = false
    const save = () => {
      // 页面可能在下一帧绘制之前被关闭或切到后台。
      if (moved) {
        const { height, fraction } = measure(root)
        if (height && Math.round(fraction * 100) > 0) pending.current = { fraction }
        moved = false
      }
      if (!pending.current) return
      const value = pending.current
      pending.current = null
      savePosition(id, value.fraction >= 0.99 ? null : value)
    }
    const measurePosition = () => {
      frame = null
      const { height, fraction } = measure(root)
      if (!height) return
      const heading = visibleSection(elements, topMargin() + 8)
      const percent = Math.round(fraction * 100)
      setActiveHeading(heading?.id || '')
      setProgress(percent)
      // 初始布局和字号改变不覆盖上次真正滚动到的位置。
      if (moved && percent > 0) {
        pending.current = { fraction }
        clearTimeout(timer)
        timer = setTimeout(save, 300)
      }
      moved = false
    }
    const update = () => { frame ??= requestAnimationFrame(measurePosition) }
    const onScroll = () => {
      moved = true
      update()
    }
    update()
    const observer = window.ResizeObserver && new ResizeObserver(update)
    observer?.observe(root)
    window.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('resize', update)
    window.addEventListener('pagehide', save)
    return () => {
      observer?.disconnect()
      cancelAnimationFrame(frame)
      clearTimeout(timer)
      save()
      window.removeEventListener('scroll', onScroll)
      window.removeEventListener('resize', update)
      window.removeEventListener('pagehide', save)
    }
  }, [id, prepared, contentRef])

  useEffect(() => {
    const root = contentRef.current
    if (!hash || !root) return
    const anchor = resolveSection(hash, prepared.sections)
    if (!anchor) return
    const target = anchor === prepared.titleId
      ? root.closest('article')?.querySelector('.article-title')
      : [...root.querySelectorAll('[id]')].find(element => element.id === anchor)
    if (!target) return

    // 图片和图表可能在定位后才撑开正文。用户主动操作后立即停止校准。
    let frame
    const align = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        target.scrollIntoView?.({ block: 'start', behavior: 'instant' })
        setActiveHeading(anchor)
      })
    }
    const observer = window.ResizeObserver && new ResizeObserver(align)
    const stop = () => {
      observer?.disconnect()
      cancelAnimationFrame(frame)
      for (const event of ['wheel', 'touchstart', 'pointerdown', 'keydown']) {
        window.removeEventListener(event, stop)
      }
    }
    target.focus({ preventScroll: true })
    align()
    observer?.observe(root)
    for (const event of ['wheel', 'touchstart', 'pointerdown', 'keydown']) {
      window.addEventListener(event, stop, { passive: true })
    }
    return stop
  }, [hash, key, contentRef, prepared])

  const dismissResume = () => {
    pending.current = null
    setResume(null)
  }
  const continueReading = () => {
    dismissResume()
    // 先收起提示，再按正文最终位置换算此前读到的百分比。
    requestAnimationFrame(() => {
      if (!contentRef.current) return
      const { start, distance } = measure(contentRef.current)
      window.scrollTo({ top: window.scrollY + start + resume.fraction * distance, behavior: 'instant' })
    })
  }
  return { activeHeading, progress, resume: hash ? null : resume, continueReading, dismissResume }
}
