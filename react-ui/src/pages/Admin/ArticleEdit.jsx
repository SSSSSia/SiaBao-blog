import { useState, useEffect, useCallback } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { Save, Eye, AlertCircle, Sparkles } from 'lucide-react'
import { toast } from 'react-toastify'
import { articleRepository } from '../../repositories/articleRepository'
import { articleApi } from '../../api/articles'
import { adminToast } from '../../utils/adminToast'
import { confirm } from '../../utils/confirmDialog'
import { useUnsavedChangesGuard } from '../../hooks/useUnsavedChangesGuard'
import { generateTempArticleId, isTempArticleId } from '../../utils/image'
import MarkdownEditor from '../../components/article/MarkdownEditor'
import { EditorSkeleton } from '../../components/ui/Skeleton'
import { useArticleRecovery } from './useArticleRecovery'
import { publicationChecks } from './publicationChecks'
import ArticleVersions from './ArticleVersions'
import './ArticleEdit.css'

const generateSlug = (title) => {
  return title
    .toLowerCase()
    .trim()
    .replace(/\s+/g, '-')
    .replace(/[^\w\u4e00-\u9fa5-]+/g, '-')
    .replace(/-+/g, '-')
    .substring(0, 200)
}

function ArticleEdit() {
  const { id } = useParams()
  return <ArticleEditor key={id || 'new'} id={id} />
}

function ArticleEditor({ id }) {
  const navigate = useNavigate()
  const isEdit = !!id

  // Get current time in text format for new articles (YYYY-MM-DD HH:mm)
  const getCurrentTimeForInput = () => {
    const now = new Date()
    const year = now.getFullYear()
    const month = String(now.getMonth() + 1).padStart(2, '0')
    const day = String(now.getDate()).padStart(2, '0')
    const hours = String(now.getHours()).padStart(2, '0')
    const minutes = String(now.getMinutes()).padStart(2, '0')
    return `${year}-${month}-${day} ${hours}:${minutes}`
  }

  // Parse date from various formats to ISO string
  const parseDateToISO = (dateString) => {
    if (!dateString || !dateString.trim()) return null

    try {
      // Handle format: YYYY-MM-DD HH:mm
      const textMatch = dateString
        .trim()
        .match(/^(\d{4})-(\d{2})-(\d{2})\s+(\d{2}):(\d{2})$/)
      if (textMatch) {
        const [, year, month, day, hours, minutes] = textMatch
        return new Date(
          `${year}-${month}-${day}T${hours}:${minutes}:00`,
        ).toISOString()
      }

      // Handle ISO format or datetime-local format
      const date = new Date(dateString)
      if (!isNaN(date.getTime())) {
        return date.toISOString()
      }
    } catch (e) {
      console.warn('Failed to parse date:', dateString, e)
    }

    return null
  }

  // Format ISO date to text format (YYYY-MM-DD HH:mm)
  const formatISOToText = useCallback((isoString) => {
    if (!isoString) return ''
    try {
      const date = new Date(isoString)
      if (isNaN(date.getTime())) return ''
      const year = date.getFullYear()
      const month = String(date.getMonth() + 1).padStart(2, '0')
      const day = String(date.getDate()).padStart(2, '0')
      const hours = String(date.getHours()).padStart(2, '0')
      const minutes = String(date.getMinutes()).padStart(2, '0')
      return `${year}-${month}-${day} ${hours}:${minutes}`
    } catch (e) {
      console.warn('Failed to format ISO date:', isoString, e)
      return ''
    }
  }, [])

  const [formData, setFormData] = useState(() => ({
    title: '', content: '', category: '', tags: '', excerpt: '',
    publishedAt: isEdit ? '' : getCurrentTimeForInput(),
  }))
  const [savedForm, setSavedForm] = useState(formData)
  const [initialArticle, setInitialArticle] = useState(null)
  const [revision, setRevision] = useState(null)
  const [loading, setLoading] = useState(isEdit)
  const [saving, setSaving] = useState(false)
  const [uploading, setUploading] = useState(false)
  const busy = saving || uploading
  const [saveError, setSaveError] = useState('')
  const [review, setReview] = useState(null)
  const hasUnsavedChanges = Object.keys(formData).some(key => formData[key] !== savedForm[key])
  const published = initialArticle?.status === 'published'
  const [errors, setErrors] = useState({})
  const [loadError, setLoadError] = useState(null)
  const [tempArticleId, setTempArticleId] = useState(() => isEdit ? null : generateTempArticleId())
  const version = revision?.revision_id || initialArticle?.updated_at || null
  const recovery = useArticleRecovery({
    id, form: formData, dirty: hasUnsavedChanges, version, tempId: tempArticleId,
  })
  const restoreVersion = copy => {
    if (!recovery.restoring(copy)) return false
    setFormData(copy.form)
    if (!isEdit && isTempArticleId(copy.tempId)) setTempArticleId(copy.tempId)
    setSaveError('')
    setErrors({})
    return true
  }

  // 当前编辑页的规范化路径，供未保存守卫 bounce-back 使用
  const currentEditPath = `/admin/articles/${id ? `${id}/edit` : 'new'}`
  const { confirmLeave } = useUnsavedChangesGuard({
    scope: 'article',
    isDirty: hasUnsavedChanges,
    currentPath: currentEditPath,
    fallbackPath: '/admin/articles',
  })

  // AI Summary states
  const [aiSummaryLoading, setAiSummaryLoading] = useState(false)
  const [generatedSummary, setGeneratedSummary] = useState('')
  const [showAISummaryModal, setShowAISummaryModal] = useState(false)

  const formFromArticle = useCallback(article => ({
      title: article.title || '',
      content: article.content || '',
      category: article.category || '',
      tags: Array.isArray(article.tags) ? article.tags.join(', ') : article.tags || '',
      excerpt: article.excerpt || '',
      publishedAt: formatISOToText(article.published_at),
    }), [formatISOToText])

  const showSavedArticle = useCallback((article) => {
    const fields = formFromArticle(article)
    setFormData(fields)
    setSavedForm(fields)
    setErrors({})
    setSaveError('')
  }, [formFromArticle])

  useEffect(() => {
    if (!(isEdit && id)) return

    let active = true

    const loadArticle = async () => {
      try {
        const response = await articleRepository.getArticleById(id)
        if (!active) return

        if (response.error) {
          setLoadError(response.error)
          toast.error(`加载文章失败: ${response.error.message}`, { autoClose: 1500 })
          return
        }

        const article = response.data
        if (!article) {
          toast.error('文章不存在', { autoClose: 1500 })
          navigate('/admin/articles')
          return
        }

        const copy = article.status === 'published' ? await articleApi.getRevision(id) : null
        if (!active) return
        setInitialArticle(article)
        setRevision(copy)
        showSavedArticle(copy || article)
      } catch (error) {
        if (!active) return
        console.error('加载文章失败:', error)
        setLoadError(error)
        toast.error('加载文章失败', { autoClose: 1500 })
      } finally {
        if (active) setLoading(false)
      }
    }

    loadArticle()
    return () => { active = false }
  }, [isEdit, id, navigate, showSavedArticle])

  const validateForm = (workingCopy) => {
    const newErrors = {}

    if (!workingCopy && (!formData.title.trim() || formData.title.trim() === '未命名笔记')) {
      newErrors.title = '请输入文章标题'
    } else if (!workingCopy && formData.title.trim().length < 2) {
      newErrors.title = '标题至少需要 2 个字符'
    } else if (formData.title.trim().length > 200) {
      newErrors.title = '标题不能超过 200 个字符'
    }

    if (!workingCopy && !formData.content.trim()) {
      newErrors.content = '请输入文章内容'
    } else if (!workingCopy && formData.content.trim().length < 10) {
      newErrors.content = '内容至少需要 10 个字符'
    }

    if (!workingCopy && !formData.category.trim()) {
      newErrors.category = '请输入文章分类'
    }

    if (!workingCopy && !formData.tags.split(',').some(tag => tag.trim())) {
      newErrors.tags = '请输入文章标签'
    }

    // Validate publishedAt format if provided
    if (formData.publishedAt && formData.publishedAt.trim()) {
      const isValidFormat = /^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}$/.test(
        formData.publishedAt.trim(),
      )
      if (!isValidFormat) {
        newErrors.publishedAt = '时间格式不正确，请使用 YYYY-MM-DD HH:mm 格式'
      } else {
        // Validate it's a real date
        const parsedDate = parseDateToISO(formData.publishedAt)
        if (!parsedDate) {
          newErrors.publishedAt = '无效的日期时间'
        }
      }
    }

    if (Object.keys(newErrors).length > 0) {
      setErrors(newErrors)
      // Scroll to first error field and focus it
      const firstErrorField = Object.keys(newErrors)[0]
      const errorElement = document.getElementById(firstErrorField)
      if (errorElement) {
        errorElement.focus()
        errorElement.scrollIntoView?.({ behavior: 'smooth', block: 'center' })
      }
      return { valid: false, errors: newErrors }
    }

    setErrors(newErrors)
    return { valid: true, errors: {} }
  }

  const handleChange = (event) => {
    const newFormData = {
      ...formData,
      [event.target.name]: event.target.value,
    }
    setFormData(newFormData)

    if (errors[event.target.name]) {
      setErrors((prev) => ({
        ...prev,
        [event.target.name]: '',
      }))
    }
  }

  const handleCancel = () => {
    if (hasUnsavedChanges) {
      confirmLeave(() => navigate('/admin/articles'))
    } else {
      navigate('/admin/articles')
    }
  }

  const handleDiscard = () => {
    confirm('放弃修订稿和本页未保存的修改？已发布的文章将保持原样。', async () => {
      setSaving(true)
      try {
        await articleApi.discardRevision(id, revision.revision_id)
        recovery.saved()
        setRevision(null)
        showSavedArticle(initialArticle)
        adminToast.saveSuccess('已恢复线上版本')
      } catch (error) {
        setSaveError(error.message)
      } finally {
        setSaving(false)
      }
    }, { confirmText: '确认放弃', cancelText: '继续编辑' })
  }

  const handleSave = async (status, reviewed = false) => {
    if (busy) return
    const workingCopy = published && status === 'draft'
    const validationResult = validateForm(status === 'draft')
    if (!isEdit && status === 'draft' && !formData.title.trim() && !formData.content.trim()) {
      adminToast.saveError('请先填写标题或正文')
      return
    }
    if (!validationResult.valid) {
      // Build detailed error message with error details
      const fieldNames = {
        title: '标题',
        content: '内容',
        category: '分类',
        tags: '标签',
        publishedAt: '发布时间',
      }

      // Group errors by type
      const emptyFields = []
      const formatErrors = []

      Object.entries(validationResult.errors).forEach(([field, message]) => {
        const fieldName = fieldNames[field] || field
        if (message.includes('格式') || message.includes('无效')) {
          formatErrors.push(`${fieldName}：${message}`)
        } else {
          emptyFields.push(fieldName)
        }
      })

      // Build error message
      let errorMessage = ''
      if (emptyFields.length > 0 && formatErrors.length > 0) {
        errorMessage = `必填项：${emptyFields.join('、')}；${formatErrors.join('；')}`
      } else if (emptyFields.length > 0) {
        errorMessage = `必填项：${emptyFields.join('、')}`
      } else if (formatErrors.length > 0) {
        errorMessage = formatErrors.join('；')
      }

      adminToast.saveError(errorMessage)
      return
    }

    setSaving(true)
    setSaveError('')

    try {
      if (status === 'published' && !reviewed) {
        const warnings = await publicationChecks(formData, id)
        if (warnings.length) {
          setReview({ warnings, form: formData })
          return
        }
      }
      setReview(null)
      const title = formData.title.trim() || (workingCopy ? '' : '未命名笔记')
      const previous = revision || initialArticle
      // 表单只显示到分钟。未改日期时保留服务端的精度和时区。
      const publishedAt = previous && formData.publishedAt === formatISOToText(previous.published_at)
        ? previous.published_at
        : parseDateToISO(formData.publishedAt)
      const articleData = {
        title,
        content: formData.content,
        excerpt: formData.excerpt.trim() || (status === 'draft' ? '' : formData.content.substring(0, 100)),
        category: formData.category.trim(),
        tags: formData.tags
          .split(',')
          .map((tag) => tag.trim())
          .filter((tag) => tag),
        published_at: publishedAt,
        base_updated_at: revision?.base_updated_at ?? initialArticle?.updated_at,
        revision_id: revision?.revision_id,
      }

      if (workingCopy) {
        const copy = await articleApi.saveRevision(id, articleData)
        recovery.saved()
        setRevision(copy)
        showSavedArticle(copy)
        adminToast.saveSuccess('修订稿已保存，线上文章保持不变')
        return
      }

      articleData.status = status
      if (isEdit && id) {
        const response = await articleRepository.updateArticle(id, articleData)
        if (response.error) throw response.error

        recovery.saved()
        adminToast.saveSuccess(
          status === 'published' ? '文章已发布' : '草稿已保存',
        )
        setSavedForm(formData)

        if (status === 'published') {
          navigate('/admin/articles')
          return
        }

        setInitialArticle(response.data)
        showSavedArticle(response.data)
      } else {
        // 新文章：传递临时 ID 用于图片迁移
        const createData = { ...articleData, slug: generateSlug(title) || tempArticleId, temp_article_id: tempArticleId }
        const response = await articleRepository.createArticle(createData)
        if (response.error) {
          adminToast.saveError(`保存失败: ${response.error.message}`)
          return
        }

        recovery.saved()
        adminToast.saveSuccess(
          status === 'published' ? '文章已发布' : '草稿已保存',
        )
        setSavedForm(formData)

        const newArticle = response.data
        navigate(`/admin/articles/${newArticle.id}/edit`, { replace: true })
      }
    } catch (error) {
      setSaveError(error.message || '保存失败，请重试')
    } finally {
      setSaving(false)
    }
  }

  const handleGenerateAISummary = async () => {
    // 检查是否有未保存的更改
    if (hasUnsavedChanges) {
      adminToast.saveInfo('请先保存文章后再生成AI摘要')
      return
    }

    // 检查是否是新文章（没有ID）
    const articleId = isEdit ? id : tempArticleId
    if (!articleId || isTempArticleId(articleId)) {
      adminToast.saveInfo('请先保存文章后再生成AI摘要')
      return
    }

    setAiSummaryLoading(true)

    try {
      const response = await articleApi.generateAISummary(articleId, revision?.revision_id)

      if (response.error) {
        adminToast.saveError(`生成摘要失败: ${response.error.message}`)
        return
      }

      const summary = response.summary
      if (!summary) {
        adminToast.saveError('生成摘要失败: 未返回摘要内容')
        return
      }

      setGeneratedSummary(summary)
      setShowAISummaryModal(true)
    } catch (error) {
      console.error('生成AI摘要失败:', error)
      adminToast.saveError('生成摘要失败，请重试')
    } finally {
      setAiSummaryLoading(false)
    }
  }

  const handleApplyAISummary = () => {
    setFormData((prev) => ({
      ...prev,
      excerpt: generatedSummary,
    }))
    setShowAISummaryModal(false)
    setGeneratedSummary('')
    adminToast.saveSuccess('已应用AI摘要')
  }

  const handleCancelAISummary = () => {
    setShowAISummaryModal(false)
    setGeneratedSummary('')
  }

  if (loading) {
    return (
      <div className='article-edit-page fade-in'>
        <div className='page-title-bar'>
          <h1>{isEdit ? '编辑文章' : '新建文章'}</h1>
        </div>
        <EditorSkeleton />
      </div>
    )
  }

  if (loadError) {
    return (
      <div className='article-edit-page fade-in'>
        <div className='loading-state'>
          <AlertCircle size={32} style={{ color: '#ef4444' }} />
          <p style={{ color: '#ef4444' }}>加载失败: {loadError.message}</p>
          <button
            className='btn'
            onClick={() => navigate('/admin/articles')}
            style={{ marginTop: '1rem' }}
          >
            返回列表
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className='article-edit-page fade-in'>
      <div className='page-title-bar'>
        <h1>{isEdit ? '编辑文章' : '新建文章'}</h1>
        {hasUnsavedChanges && (
          <span className='unsaved-indicator'>
            <AlertCircle size={16} />
            有未保存的更改{recovery.notice && ' · ' + recovery.notice}
          </span>
        )}
      </div>

      <ArticleVersions id={id} current={formData} version={version} recovery={recovery}
        fromArticle={formFromArticle} restore={restoreVersion} disabled={busy} />
      {published && (
        <div className='revision-notice'>
          <span>{revision ? '正在编辑已保存的修订稿。' : '本文已发布。'}保存修订稿不会改变线上内容。</span>
          {revision && (
            <button type='button' className='btn' onClick={handleDiscard} disabled={busy}>
              放弃修订稿
            </button>
          )}
        </div>
      )}
      <form onSubmit={(event) => event.preventDefault()} className='edit-form'>
        <div className='form-group'>
          <label htmlFor='title'>
            标题 <span className='required'>*</span>
          </label>
          <input
            id='title'
            type='text'
            name='title'
            className={`input-minimal ${errors.title ? 'input-error' : ''}`}
            value={formData.title}
            onChange={handleChange}
            placeholder='输入文章标题'
            disabled={saving}
          />
        </div>

        <div className='form-row'>
          <div className='form-group'>
            <label htmlFor='category'>
              分类 <span className='required'>*</span>
            </label>
            <input
              id='category'
              type='text'
              name='category'
              className={`input-minimal ${errors.category ? 'input-error' : ''}`}
              value={formData.category}
              onChange={handleChange}
              placeholder='发布前填写，可先保存草稿'
              disabled={saving}
            />
          </div>

          <div className='form-group'>
            <label htmlFor='tags'>
              标签 <span className='required'>*</span>
            </label>
            <input
              id='tags'
              type='text'
              name='tags'
              className={`input-minimal ${errors.tags ? 'input-error' : ''}`}
              value={formData.tags}
              onChange={handleChange}
              placeholder='发布前填写，多个标签用逗号分隔'
              disabled={saving}
            />
          </div>
        </div>

        <div className='form-group'>
          <label htmlFor='excerpt'>摘要</label>
          <div className='input-wrapper'>
            <input
              id='excerpt'
              type='text'
              name='excerpt'
              className='input-minimal'
              value={formData.excerpt}
              onChange={handleChange}
              placeholder='简短描述（可选，默认取文章前 100 字）'
              disabled={saving}
              style={{ paddingRight: '48px' }}
            />
            <button
              type='button'
              className='btn-icon-ai'
              onClick={handleGenerateAISummary}
              disabled={saving || aiSummaryLoading}
              title='使用AI生成摘要'
            >
              {aiSummaryLoading ? (
                <span className='spinner-small'></span>
              ) : (
                <Sparkles size={16} />
              )}
            </button>
          </div>
        </div>

        <div className='form-group'>
          <label htmlFor='publishedAt'>发布时间</label>
          <input
            id='publishedAt'
            type='text'
            name='publishedAt'
            className={`input-minimal ${errors.publishedAt ? 'input-error' : ''}`}
            value={formData.publishedAt}
            onChange={handleChange}
            disabled={saving}
            placeholder='YYYY-MM-DD HH:mm（如 2024-02-20 14:30）'
          />
        </div>

        <div className='form-group'>
          <label htmlFor='content'>
            内容 <span className='required'>*</span>
          </label>
          <MarkdownEditor
            value={formData.content}
            onChange={(value) => {
              setFormData((prev) => ({ ...prev, content: value }))

              if (errors.content) {
                setErrors((prev) => ({
                  ...prev,
                  content: '',
                }))
              }
            }}
            placeholder='输入文章内容(支持 Markdown)'
            disabled={saving}
            articleId={isEdit ? id : tempArticleId}
            minHeight='500px'
            onUploadChange={setUploading}
            onSave={() => handleSave('draft')}
            saveStatus={saveError || (hasUnsavedChanges ? recovery.notice || '本机保存中…' : '已同步')}
            error={!!errors.content}
          />
          {errors.content && (
            <div className='error-message'>{errors.content}</div>
          )}
        </div>

        {review?.form === formData && (
          <section className="publish-review" aria-label="发布前检查" role="alert">
            <h3>发布前请核对</h3>
            <ul>{review.warnings.map(text => <li key={text}>{text}</li>)}</ul>
            <div>
              <button type="button" className="btn" onClick={() => setReview(null)}>继续编辑</button>
              <button type="button" className="btn btn-primary" disabled={busy} onClick={() => handleSave('published', true)}>仍然发布</button>
            </div>
          </section>
        )}
        {saveError && <p role='alert' className='error-message'>{saveError}</p>}
        <div className='form-actions'>
          <button
            type='button'
            className='btn'
            onClick={handleCancel}
            disabled={saving}
          >
            取消
          </button>
          <button
            type='button'
            className='btn btn-secondary'
            onClick={() => handleSave('draft')}
            disabled={busy}
          >
            <Save size={16} />
            {saving ? '保存中…' : published ? '保存修订稿' : '保存草稿'}
          </button>
          <button type='button' className='btn btn-primary' onClick={() => handleSave('published')} disabled={busy}>
            <Eye size={16} />
            {saving ? '处理中…' : published ? '发布更新' : '发布'}
          </button>
        </div>
      </form>

      {showAISummaryModal && (
        <div className='navigation-block-modal'>
          <div className='navigation-block-content'>
            <h3>AI摘要已生成</h3>
            <div className='ai-summary-preview'>
              {generatedSummary}
            </div>
            <div className='navigation-block-actions'>
              <button className='btn' onClick={handleCancelAISummary}>
                取消
              </button>
              <button
                className='btn btn-primary'
                onClick={handleApplyAISummary}
              >
                应用摘要
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

export default ArticleEdit
