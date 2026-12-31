import { useLayoutEffect, useRef, useState } from 'react'
import './RevealPanel.css'

// 内联确认和工具栏收起时保留最后一次内容，立即退出键盘导航。
export default function RevealPanel({ children }) {
  const panel = useRef(null)
  const [content, setContent] = useState(children)
  const open = !!children
  if (open && children !== content) setContent(children)

  useLayoutEffect(() => {
    if (open || !panel.current) return
    const exit = panel.current.getAnimations?.().find(a => a.transitionProperty === 'opacity')
    let active = true
    const finish = () => { if (active) setContent(null) }
    // 无过渡时也在这次提交结束后释放旧内容。
    Promise.resolve(exit?.finished).then(finish, finish)
    return () => { active = false }
  }, [open])

  return content ? (
    <div className="reveal-panel" ref={panel} inert={!open} aria-hidden={!open}>
      <div>{content}</div>
    </div>
  ) : null
}
