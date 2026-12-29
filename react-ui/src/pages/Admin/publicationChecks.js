import { fetchPublicCatalog } from '../../queries/publicArticles'
import { renderMarkdown } from '../../utils/markdown'

const normalize = text => text.trim().replace(/\s+/g, ' ').toLowerCase()

function localURL(raw) {
  try {
    const url = new URL(raw, location.origin)
    return url.origin === location.origin || ['www.siabao.top', 'siabao.top'].includes(url.hostname) ? url : null
  } catch { return null }
}

function pathKey(value) {
  try { return decodeURI(value).replace(/\/$/, '') } catch { return value }
}

// 只探测本站静态图片。浏览器不向文章里任意第三方地址发送检查请求。
async function checkImage(src) {
  try {
    const response = await fetch(src, {
      method: 'HEAD', credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(4000),
    })
    if (response.ok && response.headers.get('content-type')?.startsWith('image/')) return null
    return '图片不存在或格式不符 · ' + src
  } catch {
    return '无法核实图片 · ' + src
  }
}

export function publicationFieldErrors(form) {
  const errors = {}
  const title = form.title.trim()
  const content = form.content.trim()
  const tags = Array.isArray(form.tags) ? form.tags : form.tags.split(',')
  if (!title || title === '未命名笔记') errors.title = '请输入文章标题'
  else if ([...title].length < 2) errors.title = '标题至少需要 2 个字符'
  else if ([...title].length > 200) errors.title = '标题不能超过 200 个字符'
  if (!content) errors.content = '请输入文章内容'
  else if ([...content.slice(0, 20)].length < 10) errors.content = '内容至少需要 10 个字符'
  if (!form.category.trim()) errors.category = '请输入文章分类'
  if (!tags.some(tag => tag.trim())) errors.tags = '请输入文章标签'
  return errors
}

const getCatalog = () => fetchPublicCatalog(true).catch(() => null)

export async function publicationChecks(form, id, catalogRequest = getCatalog()) {
  const warnings = new Set()
  if (!form.excerpt?.trim()) warnings.add('尚未填写摘要，将使用正文开头的 100 个字符')
  const [catalog, rendered] = await Promise.all([
    catalogRequest, renderMarkdown(form.content),
  ])
  const targets = new Set()
  if (!catalog) warnings.add('文章目录暂时不可用，无法核对同名文章和站内链接')
  for (const row of catalog?.articles || []) {
    if (row.id !== id && normalize(row.title) === normalize(form.title)) warnings.add('已有同名文章 · ' + row.title)
    targets.add('/articles/' + row.id)
    if (row.public_path) targets.add(pathKey(row.public_path))
  }
  // 使用实际渲染结果，排除围栏中的示例，并兼容引用式和 HTML 链接。
  const template = document.createElement('template')
  template.innerHTML = rendered.__html
  const root = template.content
  const headings = new Set()
  for (const h of root.querySelectorAll('h1,h2,h3,h4,h5,h6')) {
    const title = normalize(h.textContent)
    if (title && headings.has(title)) warnings.add('正文有重复标题 · ' + h.textContent)
    headings.add(title)
  }
  for (const a of root.querySelectorAll('a[href]')) {
    const href = a.getAttribute('href')
    const url = localURL(href)
    if (!url) continue
    const path = pathKey(url.pathname)
    if (catalog && /^\/(articles|posts)\//.test(path) && !targets.has(path)) {
      warnings.add('文章链接未找到 · ' + href)
    }
    if (href.startsWith('#') && !/^#section-\d+$/.test(href) && !root.getElementById(pathKey(href.slice(1)))) {
      warnings.add('章节链接未找到 · ' + href)
    }
  }
  const images = new Set()
  for (const img of root.querySelectorAll('img')) {
    const src = img.getAttribute('src')
    if (!src) { warnings.add('图片缺少地址'); continue }
    const url = localURL(src)
    if (url?.pathname.startsWith('/public/')) images.add(url.pathname)
  }
  const paths = [...images]
  for (let i = 0; i < paths.length; i += 5) {
    const checks = await Promise.all(paths.slice(i, i + 5).map(checkImage))
    checks.filter(Boolean).forEach(message => warnings.add(message))
  }
  return [...warnings]
}

// 同一批草稿先全部校验，复用一份公开目录。调用方确认后再提交核对过的版本。
export async function reviewDrafts(ids, getDetail) {
  const rows = []
  for (let i = 0; i < ids.length; i += 4) {
    const details = await Promise.all(ids.slice(i, i + 4).map(id => getDetail(id)))
    for (const draft of details) {
      if (draft.status === 'published') continue
      const errors = Object.values(publicationFieldErrors(draft))
      if (errors.length) return { invalid: { draft, errors } }
      if (!draft.updated_at) throw new Error('无法核对草稿版本，请刷新后再试')
      rows.push(draft)
    }
  }
  const warnings = []
  const names = new Set()
  if (rows.length) {
    const catalog = getCatalog()
    for (const row of rows) {
      const title = normalize(row.title)
      if (names.has(title)) warnings.push('选中的草稿中有同名文章 · ' + row.title)
      names.add(title)
      const checks = await publicationChecks(row, row.id, catalog)
      for (const message of checks) warnings.push('《' + row.title + '》' + message)
    }
  }
  return { rows, warnings }
}

export function publicationExcerpt(content) {
  return [...content.slice(0, 200)].slice(0, 100).join('')
}
