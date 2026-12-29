import { estimateReadingTime, renderMarkdown } from '../../utils/markdown'

// 在惰性的文档片段中增强已经过 DOMPurify 清理的正文，不改写 Markdown 源文。
export async function prepareArticle(article) {
  const template = document.createElement('template')
  template.innerHTML = (await renderMarkdown(article.content)).__html
  const fragment = template.content
  const headings = []
  const sections = []
  let titleId = ''

  for (const element of fragment.querySelectorAll('h1,h2,h3,h4,h5,h6')) {
    const text = element.textContent.trim()
    const id = element.id || element.dataset.headingId
    if (!id) continue
    // 搜索编号从零开始，包含即将在正文中隐藏的首标题。原生 HTML 标题不占 Markdown 编号。
    if (element.dataset.headingId) sections.push(id)
    if (element === fragment.firstElementChild && element.tagName === 'H1'
      && text === article?.title?.trim() && !titleId) {
      titleId = id
      element.remove()
      continue
    }
    element.id = id
    element.tabIndex = -1
    headings.push({ id, text, level: Number(element.tagName[1]) })
  }

  for (const pre of fragment.querySelectorAll('pre')) {
    const code = pre.querySelector('code')
    if (!code) continue
    const wrapper = document.createElement('div')
    wrapper.className = 'reading-code'
    const bar = document.createElement('div')
    bar.className = 'reading-code-bar'
    bar.textContent = code.className.match(/language-(\S+)/)?.[1] || '代码'
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'reading-copy-code'
    button.textContent = '复制代码'
    bar.append(button)
    pre.replaceWith(wrapper)
    wrapper.append(bar, pre)
  }

  for (const image of fragment.querySelectorAll('img[src]')) {
    if (image.closest('a')) continue
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'reading-open-image'
    button.setAttribute('aria-label', image.alt ? `放大图片：${image.alt}` : '放大图片')
    image.replaceWith(button)
    button.append(image)
  }

  return { fragment, titleId, headings, sections, readingTime: estimateReadingTime(article?.content) }
}

export function resolveSection(hash, sections) {
  try {
    const id = decodeURIComponent(hash.slice(1))
    const match = id.match(/^section-(\d+)$/)
    return match ? sections[Number(match[1])] : id
  } catch {
    return ''
  }
}

export async function copyText(text) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
    const input = document.createElement('textarea')
    input.value = text
    input.style.cssText = 'position:fixed;left:-9999px'
    const focused = document.activeElement
    document.body.append(input)
    try {
      input.select()
      return !!document.execCommand?.('copy')
    } finally {
      input.remove()
      focused?.focus({ preventScroll: true })
    }
  } catch {
    return false
  }
}
