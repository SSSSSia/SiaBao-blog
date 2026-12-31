import { useModalDialog } from '../../hooks/useModalDialog'
import { createPortal } from 'react-dom'
import { useNavigate } from 'react-router-dom'
import SearchField from '../article/SearchField'
import { articleMatchPath } from '../../utils/searchHistory'

export default function QuickSearch({ onClose }) {
  const navigate = useNavigate()
  const { dialog, dismiss } = useModalDialog(onClose, 'input')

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
