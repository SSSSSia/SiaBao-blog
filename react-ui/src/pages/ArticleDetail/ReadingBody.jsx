import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Minus, Plus, X } from 'lucide-react'
import { copyText } from './articleContent'

function ImagePreview({ image, onClose }) {
  const dialog = useRef(null)
  const [zoom, setZoom] = useState(100)

  useEffect(() => {
    const node = dialog.current
    const previous = document.activeElement
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    if (node.showModal) node.showModal()
    else node.setAttribute('open', '')
    const onEscape = (event) => {
      if (event.key === 'Escape') onClose(null)
    }
    document.addEventListener('keydown', onEscape)
    return () => {
      document.removeEventListener('keydown', onEscape)
      document.body.style.overflow = overflow
      node.close?.()
      previous?.focus({ preventScroll: true })
    }
  }, [onClose])

  return createPortal(
    <dialog
      ref={dialog} className='reading-image-dialog' aria-label='图片预览'
      onCancel={() => onClose(null)}
    >
      <div className='reading-image-toolbar'>
        <button aria-label='缩小' disabled={zoom <= 50} onClick={() => setZoom(zoom - 25)}>
          <Minus size={18} />
        </button>
        <button aria-label='还原缩放' onClick={() => setZoom(100)}>{zoom}%</button>
        <button aria-label='放大' disabled={zoom >= 300} onClick={() => setZoom(zoom + 25)}>
          <Plus size={18} />
        </button>
        <button aria-label='关闭预览' onClick={() => onClose(null)}><X size={19} /></button>
      </div>
      <div className='reading-image-canvas' onClick={(e) => {
        if (e.target === e.currentTarget) onClose(null)
      }}>
        <img
          src={image.src} alt={image.alt}
          style={{ width: `${zoom}%`, height: `${zoom}%`, cursor: zoom > 100 ? 'zoom-out' : 'zoom-in' }}
          onClick={() => setZoom(zoom > 100 ? 100 : 200)}
        />
      </div>
    </dialog>,
    document.body,
  )
}

export default function ReadingBody({ contentRef }) {
  const [preview, setPreview] = useState(null)
  const timers = useRef(new Map())
  useEffect(() => {
    const pending = timers.current
    return () => pending.forEach(clearTimeout)
  }, [])

  const handleClick = async (event) => {
    const button = event.target.closest('button')
    if (button?.matches('.reading-copy-code')) {
      const code = button.closest('.reading-code')?.querySelector('pre code')
      if (!code) return
      const ok = await copyText(code.textContent)
      if (!button.isConnected) return
      button.textContent = ok ? '已复制' : '复制失败，请手动选择'
      clearTimeout(timers.current.get(button))
      timers.current.set(button, setTimeout(() => {
        button.textContent = '复制代码'
        timers.current.delete(button)
      }, 1800))
    } else if (button?.matches('.reading-open-image')) {
      const image = button.querySelector('img')
      if (image) setPreview({ src: image.getAttribute('src'), alt: image.alt })
    }
  }

  return (
    <>
      <div ref={contentRef} className='article-content prose' onClick={handleClick} />
      {preview && <ImagePreview image={preview} onClose={setPreview} />}
    </>
  )
}
