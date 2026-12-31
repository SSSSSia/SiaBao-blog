import { useLayoutEffect, useRef } from 'react'

// 原生对话框在退场结束前保持模态，避免点击穿透和滚动条提前回跳。
export function useModalDialog(onClose, initialFocus) {
  const dialog = useRef(null)
  useLayoutEffect(() => {
    const node = dialog.current
    const opener = document.activeElement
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
    if (initialFocus) node.querySelector(initialFocus)?.focus({ preventScroll: true })
    return () => {
      if (node.open) node.close?.()
      body.style.overflow = overflow
      if (supportsGutter) root.style.scrollbarGutter = scrollbarGutter
      else body.style.paddingInlineEnd = paddingInlineEnd
      opener?.focus({ preventScroll: true })
    }
  }, [initialFocus])

  // 确认与取消共用退场逻辑，只有第一次选择的回调会执行。
  function closeWith(callback) {
    const node = dialog.current
    if (!node || node.hasAttribute('inert')) return false
    node.setAttribute('inert', '')
    const finish = () => {
      if (dialog.current !== node) return
      node.close?.()
      callback?.()
    }
    // 键盘、点击遮罩与关闭按钮共用同一次退出。无过渡时同步结束。
    const exit = node.getAnimations?.().find(animation =>
      animation.transitionProperty === 'transform' || animation.transitionProperty === 'opacity'
    )
    if (exit) exit.finished.then(finish, finish)
    else finish()
    return true
  }

  function dismiss() {
    return closeWith(onClose)
  }

  function cancel(event) {
    event.preventDefault()
    dismiss()
  }

  function handleKey(event) {
    if (event.key !== 'Escape') return
    // 只关闭顶层弹窗，不让同一次 Esc 同时退出专注阅读或编辑器全屏。
    event.stopPropagation()
    if (!event.defaultPrevented && !event.nativeEvent.isComposing) cancel(event)
  }

  return { dialog, dismiss, closeWith, dialogProps: { ref: dialog, onCancel: cancel, onKeyDown: handleKey } }
}
