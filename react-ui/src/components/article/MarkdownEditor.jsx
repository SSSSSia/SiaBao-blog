import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import {
  Bold, Code, CodeXml, Columns2, Eye, Heading2, ImagePlus, Images, Italic, Link2,
  List, ListOrdered, ListTree, Maximize2, Minimize2, Minus, Quote, Save, X,
} from 'lucide-react'
import { toast } from 'react-toastify'
import { uploadImage } from '../../api/upload'
import { usePublicCatalog } from '../../queries/publicArticles'
import { estimateReadingTime, renderMarkdown } from '../../utils/markdown'
import { useDebounce } from '../../hooks/useDebounce'
import { useModalDialog } from '../../hooks/useModalDialog'
import { goToOffset, linkQuery, outlineOf, syncPosition } from './editorTools'
import './MarkdownEditor.css'

const MediaManage = lazy(() => import('../../pages/Admin/MediaManage'))

function MediaPicker({ pick, close }) {
  const { dialogProps, dismiss, closeWith } = useModalDialog(close)
  const choose = row => closeWith(() => {
    pick(row.url, '图片')
    close()
  })
  return (
    <dialog {...dialogProps} className="motion-dialog media-picker" aria-label="选择已有图片">
      <Suspense fallback={<p>加载图片库…</p>}>
        <MediaManage onPick={choose} onClose={dismiss} />
      </Suspense>
    </dialog>
  )
}

function MobilePreview({ children, onClose }) {
  const { dialogProps, dismiss } = useModalDialog(onClose, '.fullscreen-preview-close')
  return (
    <dialog {...dialogProps} className="motion-dialog fullscreen-preview-modal" aria-label="预览文章">
      <div className="fullscreen-preview-header">
        <span>预览</span>
        <button type="button" className="fullscreen-preview-close" onClick={dismiss} aria-label="关闭预览"><X size={20} /></button>
      </div>
      <div className="fullscreen-preview-content">{children}</div>
    </dialog>
  )
}

// 大纲和站内链接在收起时立即停止交互，短暂保留原内容用于退场。
function useWritingPanel(initial) {
  const [active, setActive] = useState(initial)
  const [leaving, setLeaving] = useState(null)
  useEffect(() => {
    if (!leaving) return
    const timer = setTimeout(() => setLeaving(null), 160)
    return () => clearTimeout(timer)
  }, [leaving])

  function change(next) {
    if (!active && !next) return
    setLeaving(!next && window.matchMedia?.('(prefers-reduced-motion: no-preference)').matches ? active : null)
    setActive(next)
  }
  return [active, change, leaving]
}

const formatting = [
  ['粗体', Bold, '**', '**', '粗体文本'],
  ['斜体', Italic, '*', '*', '斜体文本'],
  ['二级标题', Heading2, '## ', '', '标题'],
  ['引用', Quote, '> ', '', '引用内容'],
  ['行内代码', Code, '`', '`', '代码'],
  ['代码块', CodeXml, '\n```\n', '\n```\n', '代码'],
  ['链接', Link2, '[', '](https://)', '链接文本'],
  ['无序列表', List, '\n- ', '', '列表项'],
  ['有序列表', ListOrdered, '\n1. ', '', '列表项'],
  ['分割线', Minus, '\n---\n', '', ''],
]

export default function MarkdownEditor({
  value = '', onChange, placeholder = '输入文章内容（支持 Markdown）...', disabled = false,
  articleId = null, minHeight = '400px', error = false, onSave, saveStatus, onUploadChange,
}) {
  const [content, setContent] = useState(value)
  const [isUploading, setIsUploading] = useState(false)
  const [showPreview, setShowPreview] = useState(false)
  const [full, setFull] = useState(false)
  const [picker, setPicker] = useState(false)
  const [outline, setOutline, leavingOutline] = useWritingPanel(false)
  const [synced, setSynced] = useState(true)
  const [mobile, setMobile] = useState(() => window.innerWidth <= 768)
  const [suggestion, setSuggestion, leavingSuggestion] = useWritingPanel(null)
  const [selected, setSelected] = useState(0)
  const [preview, setPreview] = useState(null)
  const textareaRef = useRef(null)
  const previewRef = useRef(null)
  const dropZoneRef = useRef(null)
  const fileInputRef = useRef(null)
  const debouncedContent = useDebounce(content, 350)
  const catalog = usePublicCatalog(!!suggestion)
  const displayed = suggestion || leavingSuggestion
  const matches = displayed ? (catalog.data?.articles || []).filter(row =>
    row.id !== articleId && (row.title + ' ' + row.slug).toLowerCase().includes(displayed.query)
  ).slice(0, 8) : []
  const showOutline = outline || leavingOutline
  const headings = useMemo(() => showOutline ? outlineOf(content).headings : [], [showOutline, content])
  const count = useMemo(() => content.replace(/\s/g, '').length, [content])
  const minutes = useMemo(() => estimateReadingTime(content), [content])
  const mobilePreview = mobile && showPreview

  useEffect(() => { setContent(value) }, [value])
  useEffect(() => {
    const resize = () => setMobile(window.innerWidth <= 768)
    window.addEventListener('resize', resize)
    return () => window.removeEventListener('resize', resize)
  }, [])
  useEffect(() => {
    if (!full) return
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = overflow }
  }, [full])
  useEffect(() => {
    if (!showPreview || !debouncedContent) return
    let cancelled = false
    renderMarkdown(debouncedContent).then(html => {
      if (!cancelled) setPreview({ source: debouncedContent, html })
    })
    return () => { cancelled = true }
  }, [debouncedContent, showPreview])
  useEffect(() => {
    if (synced && showPreview && !mobile) syncPosition(textareaRef.current, previewRef.current)
  }, [preview, synced, showPreview, mobile])
  useEffect(() => {
    if (suggestion) document.getElementById('writing-match-' + selected)?.scrollIntoView?.({ block: 'nearest' })
  }, [selected, suggestion, catalog.data])

  const update = (text, query = null) => {
    setContent(text)
    onChange?.(text)
    setSuggestion(query)
    setSelected(0)
  }
  const replace = (start, end, text, selectStart = text.length, selectEnd = selectStart) => {
    const area = textareaRef.current
    if (!area || area.disabled) return
    update(area.value.slice(0, start) + text + area.value.slice(end))
    requestAnimationFrame(() => {
      area.focus({ preventScroll: true })
      area.setSelectionRange(start + selectStart, start + selectEnd)
    })
  }
  const format = ([, , before, after, fallback]) => {
    const area = textareaRef.current
    const { selectionStart: start, selectionEnd: end } = area
    const target = area.value.slice(start, end) || fallback
    replace(start, end, before + target + after, before.length, before.length + target.length)
  }
  const link = row => {
    const { start, end } = suggestion
    const tail = content.slice(end, end + 2) === ']]' ? 2 : 0
    const title = row.title.replace(/[\\[\]]/g, '\\$&')
    const href = row.public_path || '/articles/' + encodeURIComponent(row.id)
    replace(start, end + tail, '[' + title + '](' + href + ')')
  }
  const closePreview = () => {
    setShowPreview(false)
    requestAnimationFrame(() => textareaRef.current?.focus({ preventScroll: true }))
  }
  const keyDown = event => {
    if (picker || mobilePreview || event.nativeEvent.isComposing) return
    const key = event.key
    if (key === 'Escape') {
      if (suggestion) setSuggestion(null)
      else if (outline && mobile) setOutline(false)
      else if (full) setFull(false)
      else setOutline(false)
      return
    }
    if (event.target !== textareaRef.current || disabled) return
    if (suggestion && matches.length && ['ArrowUp', 'ArrowDown', 'Enter'].includes(key)) {
      event.preventDefault()
      if (key === 'Enter') link(matches[selected] || matches[0])
      else setSelected((selected + (key === 'ArrowUp' ? -1 : 1) + matches.length) % matches.length)
      return
    }
    if (!event.ctrlKey && !event.metaKey) return
    if (['b', 'i'].includes(key.toLowerCase())) {
      event.preventDefault()
      format(formatting[key.toLowerCase() === 'b' ? 0 : 1])
    } else if (key.toLowerCase() === 's' && onSave) {
      event.preventDefault()
      if (!isUploading) onSave()
    }
  }

  // 处理图片上传
  const handleImageUpload = async (file) => {
    // 验证文件类型
    const allowedTypes = [
      'image/jpeg',
      'image/png',
      'image/gif',
      'image/svg+xml',
      'image/webp',
    ]
    if (!allowedTypes.includes(file.type)) {
      toast.error('不支持的图片格式，请选择 JPG、PNG、GIF、SVG 或 WebP', { autoClose: 1500 })
      return null
    }

    // 验证文件大小（5MB）
    const maxSize = 5 * 1024 * 1024
    if (file.size > maxSize) {
      toast.error('图片大小不能超过 5MB', { autoClose: 1500 })
      return null
    }

    try {
      const result = await uploadImage(file, articleId)

      if (result && result.url) {
        toast.success('图片上传成功', { autoClose: 1500 })
        return result.url
      } else {
        toast.error('图片上传失败', { autoClose: 1500 })
        return null
      }
    } catch (error) {
      console.error('图片上传失败:', error)
      toast.error(`图片上传失败: ${error.message || '未知错误'}`, { autoClose: 1500 })
      return null
    }
  }


  const insertImage = (url, label) => {
    const area = textareaRef.current
    if (!area || !url) return
    const text = '\n\n![' + label.replace(/[[\]]/g, '') + '](' + url + ')\n'
    replace(area.selectionStart, area.selectionStart, text)
  }
  const upload = async file => {
    if (!file || disabled || isUploading) return
    setIsUploading(true)
    onUploadChange?.(true)
    try {
      const url = await handleImageUpload(file)
      if (url) insertImage(url, file.name || '图片')
    } finally {
      setIsUploading(false)
      onUploadChange?.(false)
    }
  }
  const paste = event => {
    const file = Array.from(event.clipboardData?.files || []).find(item => item.type.startsWith('image/'))
    if (file) { event.preventDefault(); void upload(file) }
  }
  const renderPreview = () => {
    if (!content) return <div className="preview-empty">暂无内容</div>
    if (!preview) return <div className="preview-empty">正在渲染预览…</div>
    return <div className="preview-content prose" dangerouslySetInnerHTML={preview.html} />
  }
  const editorLabel = full ? '退出全屏' : '全屏写作'
  const previewLabel = showPreview ? '隐藏预览' : '显示预览'
  const toggleFull = () => {
    setFull(!full)
    textareaRef.current?.focus({ preventScroll: true })
  }
  return (
    <div
      className={`markdown-editor${isUploading ? ' uploading' : ''}${error ? ' editor-error' : ''}${full ? ' writing-full' : ''}`}
      ref={dropZoneRef} onKeyDown={keyDown}
      style={{ '--editor-height': minHeight }}
      onDrop={event => {
        event.preventDefault()
        event.currentTarget.classList.remove('drag-over')
        void upload(event.dataTransfer.files?.[0])
      }}
      onDragOver={event => event.preventDefault()}
      onDragEnter={event => {
        if (event.dataTransfer.types.includes('Files')) event.currentTarget.classList.add('drag-over')
      }}
      onDragLeave={event => {
        if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.classList.remove('drag-over')
      }}
    >
      <div className="writing-modes">
        <button type="button" aria-pressed={outline} onClick={() => setOutline(!outline)}><ListTree size={16} />大纲</button>
        <button type="button" aria-pressed={showPreview} aria-label={previewLabel} title={previewLabel}
          onClick={() => { setShowPreview(!showPreview); setSuggestion(null) }}>
          {mobile ? <Eye size={16} /> : <Columns2 size={16} />}预览
        </button>
        {!mobile && showPreview && <button type="button" aria-pressed={synced} onClick={() => setSynced(!synced)}>同步滚动</button>}
        {full && onSave && <button type="button" disabled={disabled || isUploading} onClick={onSave}>
          <Save size={16} />保存
        </button>}
        <button type="button" onClick={toggleFull} aria-label={editorLabel} title={editorLabel}>
          {full ? <Minimize2 size={16} /> : <Maximize2 size={16} />}{mobile ? (full ? '退出' : '全屏') : editorLabel}
        </button>
      </div>
      <div className="editor-toolbar">
        <div className="toolbar-group">
          {formatting.map(item => {
            const [label, Icon] = item
            return <button key={label} type="button" className="toolbar-btn" onClick={() => format(item)}
              aria-label={label} title={label} disabled={disabled}><Icon size={16} /></button>
          })}
          <button type="button" className="toolbar-btn" onClick={() => fileInputRef.current?.click()}
            disabled={disabled || isUploading} aria-label="上传图片" title="上传图片">
            <ImagePlus size={17} />
          </button>
          <button type="button" className="toolbar-btn" disabled={disabled || isUploading}
            aria-label="从资源库插入" title="从资源库插入" onClick={() => setPicker(true)}>
            <Images size={17} />
          </button>
        </div>
      </div>
      <input type="file" ref={fileInputRef} accept="image/*" hidden onChange={e => {
        void upload(e.target.files?.[0])
        e.target.value = ''
      }} />
      <div className="editor-container">
        {showOutline && <nav className="writing-outline" aria-label="正文大纲" inert={!outline} aria-hidden={!outline}>
          <h4>正文大纲</h4>
          {!headings.length && <p>用 # 书写章节标题</p>}
          {headings.map(h => <button type="button" key={h.offset}
            style={{ paddingLeft: 10 + 10 * (h.level - 1) }} onClick={() => {
              if (mobile) setOutline(false)
              goToOffset(textareaRef.current, h.offset)
            }}>{h.text}</button>)}
        </nav>}
        <div className="editor-pane">
          <textarea
            id="content" ref={textareaRef} value={content}
            onChange={event => {
              const { value: input, selectionStart } = event.target
              update(input, linkQuery(input, selectionStart))
            }}
            onClick={() => setSuggestion(null)}
            onKeyUp={event => {
              if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) setSuggestion(null)
            }}
            onScroll={event => {
              if (synced && !mobile) syncPosition(event.currentTarget, previewRef.current)
            }}
            onPaste={paste}
            placeholder={placeholder}
            disabled={disabled}
            className="editor-textarea"
            aria-autocomplete="list"
            aria-controls={suggestion ? 'writing-matches' : undefined}
            aria-activedescendant={suggestion && matches[selected] ? 'writing-match-' + selected : undefined}
          />
          {displayed && <div id="writing-matches" role="listbox" aria-label="插入站内文章" className="writing-matches"
            inert={!suggestion} aria-hidden={!suggestion}>
            {catalog.isFetching && <p>正在读取文章…</p>}
            {!matches.length && !catalog.isFetching && <p>{catalog.isError ? '无法读取文章目录' : '没有匹配的文章'}</p>}
            {matches.map((row, i) => (
              <button type="button" role="option" key={row.id} id={'writing-match-' + i} aria-selected={i === selected}
                onClick={() => suggestion && link(row)}>{row.title}</button>
            ))}
          </div>}
        </div>
        {showPreview && !mobile && <div className="preview-pane" ref={previewRef} onScroll={event => {
          if (synced) syncPosition(event.currentTarget, textareaRef.current)
        }}>{renderPreview()}</div>}
        {isUploading && <div className="upload-overlay">正在上传图片…</div>}
      </div>
      <div className="editor-statusbar">
        <span className="word-count">{count} 字 · 约 {minutes} 分钟阅读</span>
        <span className="upload-hint">{full && saveStatus ? saveStatus : '输入 [[ 引用文章'}</span>
      </div>
      {picker && <MediaPicker pick={insertImage} close={() => setPicker(false)} />}
      {mobilePreview && <MobilePreview onClose={closePreview}>{renderPreview()}</MobilePreview>}
    </div>
  )
}
