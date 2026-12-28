import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate } from 'react-router-dom'
import SearchField from '../article/SearchField'
import { articleMatchPath } from '../../utils/searchHistory'

export default function QuickSearch({ onClose }) {
  const navigate = useNavigate()
  const dialog = useRef(null)
  useEffect(() => {
    const node = dialog.current
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    if (node.showModal) node.showModal()
    else node.setAttribute('open', '')
    node.querySelector('input').focus()
    return () => {
      node.close?.()
      document.body.style.overflow = overflow
    }
  }, [])
  function go(path) {
    onClose()
    navigate(path)
  }
  // 专注阅读会隐藏页头，弹窗需要挂到可见的顶层容器。
  return createPortal(
    <dialog ref={dialog} className="quick-search-dialog" aria-label="全站搜索"
      onKeyDown={event => { if (event.key === 'Escape') event.stopPropagation() }}
      onCancel={event => { event.preventDefault(); onClose() }}
      onClick={event => { if (event.target === dialog.current) onClose() }}>
      <SearchField onClose={onClose}
        onSearch={term => go('/search?q=' + encodeURIComponent(term))}
        onOpenArticle={item => go(articleMatchPath(item))} />
    </dialog>,
    document.body,
  )
}
