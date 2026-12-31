import { useLayoutEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate } from 'react-router-dom'
import SearchField from '../article/SearchField'
import { articleMatchPath } from '../../utils/searchHistory'

export default function QuickSearch({ onClose }) {
  const navigate = useNavigate()
  const dialog = useRef(null)
  useLayoutEffect(() => {
    const node = dialog.current
    const { body, documentElement: root } = document
    const { overflow, paddingInlineEnd } = body.style
    const { scrollbarGutter } = root.style
    const supportsGutter = scrollbarGutter !== undefined
    // 只保留原本存在的滚动条宽度，短页面和悬浮滚动条无需补偿。
    const width = root.clientWidth
    const gap = window.innerWidth - width
    if (width > 0 && gap > 0 && !getComputedStyle(root).scrollbarGutter?.includes('stable')) {
      if (supportsGutter) root.style.scrollbarGutter = 'stable'
      else body.style.paddingInlineEnd = `calc(${getComputedStyle(body).paddingInlineEnd} + ${gap}px)`
    }
    body.style.overflow = 'hidden'
    if (node.showModal) node.showModal()
    else node.setAttribute('open', '')
    node.querySelector('input').focus({ preventScroll: true })
    return () => {
      if (node.open) node.close?.()
      body.style.overflow = overflow
      if (supportsGutter) root.style.scrollbarGutter = scrollbarGutter
      else body.style.paddingInlineEnd = paddingInlineEnd
    }
  }, [])

  function dismiss() {
    const node = dialog.current
    if (node.hasAttribute('inert')) return
    node.setAttribute('inert', '')
    const finish = () => {
      if (dialog.current !== node) return
      node.close?.()
      onClose()
    }
    // 等实际的淡出过渡结束。无动画时立即关闭，路由跳转也无需等待。
    const fade = node.getAnimations?.().find(animation => animation.transitionProperty === 'opacity')
    if (fade) fade.finished.then(finish, finish)
    else finish()
  }

  function go(path) {
    if (dialog.current.hasAttribute('inert')) return
    dialog.current.close?.()
    onClose()
    navigate(path)
  }
  // 专注阅读会隐藏页头，弹窗需要挂到可见的顶层容器。
  return createPortal(
    <dialog ref={dialog} className="quick-search-dialog" aria-label="全站搜索"
      onKeyDown={event => { if (event.key === 'Escape') event.stopPropagation() }}
      onCancel={event => { event.preventDefault(); dismiss() }}
      onClick={event => { if (event.target === dialog.current) dismiss() }}>
      <SearchField onClose={dismiss}
        onSearch={term => go('/search?q=' + encodeURIComponent(term))}
        onOpenArticle={item => go(articleMatchPath(item))} />
    </dialog>,
    document.body,
  )
}
