import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useLocation, useNavigationType } from 'react-router-dom'
import { readPosition, savePosition, setArticleRead } from '../../utils/readingLibrary'
import { recordActivity } from '../../hooks/usePublicActivity'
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

function restorePosition(root, position) {
  if (!root || !position) return
  const { start, distance } = measure(root)
  window.scrollTo({ top: window.scrollY + start + position.fraction * distance, behavior: 'instant' })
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
  const { hash, key, state } = useLocation()
  const navigation = useNavigationType()
  // 浏览器前进、后退和刷新都会保留旧 state，仅接受新点击发出的续读请求。
  const autoResume = navigation === 'PUSH' && state?.resumeReading === true && !hash
  const fromOutline = navigation === 'REPLACE' && state?.fromOutline === true
  const scrollingTo = useRef(null)
  const [activeHeading, setActiveHeading] = useState('')
  const [progress, setProgress] = useState(0)
  const [resume, setResume] = useState(() => hash || autoResume ? null : readPosition(id))
  const pending = useRef(null)
  const endHandled = useRef(false)
  const finished = useRef(null)

  useLayoutEffect(() => {
    contentRef.current?.replaceChildren(prepared.fragment.cloneNode(true))
  }, [prepared, contentRef])

  useLayoutEffect(() => {
    if (!autoResume || !contentRef.current) return
    // 等待异步加载的正文排版，离开文章或切换到章节链接时取消。
    const frame = requestAnimationFrame(() => restorePosition(contentRef.current, readPosition(id)))
    return () => cancelAnimationFrame(frame)
  }, [autoResume, key, id, contentRef, prepared])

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
      // 只在到达文末时标记一次，浏览页脚时尊重手动取消已读的选择。
      if (value.fraction >= 0.99) {
        if (finished.current !== id) {
          finished.current = id
          recordActivity({ kind: 'finish', source: '/articles/' + encodeURIComponent(id) })
        }
        if (!endHandled.current) setArticleRead(id, true)
        endHandled.current = true
      } else {
        endHandled.current = false
        savePosition(id, value)
      }
    }
    const measurePosition = () => {
      frame = null
      const { height, fraction } = measure(root)
      if (!height) return
      const heading = visibleSection(elements, topMargin() + 8)
      const percent = Math.round(fraction * 100)
      // 点击目录后直接高亮目标，沿途的章节只需更新阅读进度。
      if (!scrollingTo.current) setActiveHeading(heading?.id || '')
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

    // 只有主动点击目录时平滑滚动。刷新、分享链接和历史导航直接定位。
    const smooth = fromOutline && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    let frame
    let destination
    const align = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        // 图片或图表加载可能改变落点；忽略 ResizeObserver 的首帧及无关变化。
        const next = window.scrollY + target.getBoundingClientRect().top - topMargin()
        if (destination !== undefined && Math.abs(next - destination) < 1) return
        destination = next
        scrollingTo.current = smooth ? anchor : null
        target.scrollIntoView?.({ block: 'start', behavior: smooth ? 'smooth' : 'instant' })
        setActiveHeading(anchor)
      })
    }
    const observer = window.ResizeObserver && new ResizeObserver(align)
    const release = () => { scrollingTo.current = null }
    const stop = () => {
      release()
      document.removeEventListener('scrollend', release)
      observer?.disconnect()
      cancelAnimationFrame(frame)
      for (const event of ['wheel', 'touchstart', 'pointerdown', 'keydown']) {
        window.removeEventListener(event, stop)
      }
    }
    target.focus({ preventScroll: true })
    align()
    observer?.observe(root)
    if (smooth) document.addEventListener('scrollend', release)
    for (const event of ['wheel', 'touchstart', 'pointerdown', 'keydown']) {
      window.addEventListener(event, stop, { passive: true })
    }
    return stop
  }, [hash, key, contentRef, prepared, fromOutline])

  const dismissResume = () => {
    pending.current = null
    endHandled.current = !!contentRef.current && measure(contentRef.current).fraction >= 0.99
    setResume(null)
  }
  const continueReading = () => {
    dismissResume()
    // 先收起提示，再按正文最终位置换算此前读到的百分比。
    requestAnimationFrame(() => restorePosition(contentRef.current, resume))
  }
  return { activeHeading, progress, resume: hash || autoResume ? null : resume, continueReading, dismissResume }
}
