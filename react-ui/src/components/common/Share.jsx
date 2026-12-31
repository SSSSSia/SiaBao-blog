/**
 * 分享组件
 * 支持微信扫码、链接复制
 */

import { useEffect, useRef, useState } from 'react'
import { useModalDialog } from '../../hooks/useModalDialog'
import {
  Share2,
  Copy,
  Check,
  X,
} from 'lucide-react'
import './Share.css'

export default function Share({ url }) {
  const [showModal, setShowModal] = useState(false)
  return (
    <>
      <button type="button" className="share-button" onClick={() => setShowModal(true)}
        aria-haspopup="dialog" title="分享文章">
        <Share2 size={18} />
        <span>分享</span>
      </button>
      {showModal && <ShareDialog url={url} onClose={() => setShowModal(false)} />}
    </>
  )
}

function ShareDialog({ url, onClose }) {
  const { dialogProps, dismiss } = useModalDialog(onClose)
  const [copied, setCopied] = useState(false)
  const input = useRef(null)
  const timer = useRef(null)
  useEffect(() => () => clearTimeout(timer.current), [])

  async function handleCopyLink() {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url)
      } else {
        // 模态框外的元素不能获得焦点，直接使用框内的只读链接。
        const previous = document.activeElement
        input.current.select()
        const success = document.execCommand('copy')
        previous?.focus({ preventScroll: true })
        if (!success) return
      }
      if (!input.current) return
      setCopied(true)
      clearTimeout(timer.current)
      timer.current = setTimeout(() => setCopied(false), 2000)
    } catch {
      input.current?.select()
    }
  }

  const qrcodeUrl = `https://api.qrserver.com/v1/create-qr-code/?size=200x200&data=${encodeURIComponent(url)}`
  return (
    <dialog {...dialogProps} className="preview-dialog share-modal" aria-label="分享文章"
      onClick={event => { if (event.target === event.currentTarget) dismiss() }}>
      {/* 模态框头部 */}
      <div className="share-modal-header">
        <h3 className="share-modal-title">分享文章</h3>
        <button
          className="share-modal-close"
          aria-label="关闭分享"
          type="button"
          onClick={dismiss}
        >
          <X size={20} />
        </button>
      </div>

      {/* 分享方式 */}
      <div className="share-modal-body">
        {/* 复制链接 */}
        <div className="share-section">
          <h4 className="share-section-title">复制链接</h4>
          <div className="share-link-box">
            <input
              ref={input}
              type="text"
              className="share-link-input"
              aria-label="文章链接"
              value={url}
              readOnly
            />
            <button
              className={`share-link-copy ${copied ? 'share-link-copy-copied' : ''}`}
              type="button"
              onClick={handleCopyLink}
            >
              {copied ? (
                <>
                  <Check size={16} />
                  已复制
                </>
              ) : (
                <>
                  <Copy size={16} />
                  复制
                </>
              )}
            </button>
          </div>
        </div>

        {/* 微信扫码 */}
        <div className="share-section">
          <h4 className="share-section-title">微信扫码</h4>
          <div className="share-qrcode">
            <img src={qrcodeUrl} alt="分享二维码" />
          </div>
        </div>
      </div>
    </dialog>
  )
}
