import DOMPurify from 'dompurify';
import { compileMarkdown } from './markdownCore';

// 可选资源加载失败时仍保留原文和纯文本代码。不要因预览组件的请求失败而刷新未保存的编辑页。
export async function renderMarkdown(markdown) {
  if (!markdown) return { __html: '' };
  try {
    const document = compileMarkdown(markdown);
    const [renderMath, highlight] = await Promise.all([
      document.hasMath
        ? import('./mathRenderer').then(module => module.renderMath).catch(() => null)
        : null,
      document.languages.size
        ? import('./codeHighlight').then(module => module.loadHighlight(document.languages)).catch(() => null)
        : null,
    ]);
    const processedHtml = document.render({ renderMath, highlight });
    const cleanHtml = DOMPurify.sanitize(processedHtml, {
      ALLOWED_TAGS: [
        'p', 'br', 'strong', 'em', 'u', 's', 'a',
        'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
        'ul', 'ol', 'li',
        'blockquote',
        'code', 'pre',
        'table', 'thead', 'tbody', 'tr', 'th', 'td',
        'img',
        'hr',
        'div', 'span',
        // KaTeX 相关标签
        'math', 'semantics', 'mrow', 'mi', 'mn', 'mo', 'mtext',
        'mspace', 'msqrt', 'mfrac', 'msub', 'msup', 'msubsup',
        'munder', 'mover', 'munderover', 'mtable', 'mtr', 'mtd',
        'annotation', 'svg', 'path',
      ],
      ALLOWED_ATTR: [
        'href', 'src', 'alt', 'title', 'target',
        'class', 'id',
        'data-*',
        'style',
        'loading',
        // KaTeX 相关属性
        'xmlns', 'viewBox', 'width', 'height', 'preserveAspectRatio',
        'd', 'stroke', 'stroke-width', 'fill', 'stroke-linecap',
        'stroke-linejoin', 'stroke-dasharray', 'stroke-dashoffset',
        'stroke-miterlimit', 'encoding',
        'aria-hidden', // 建议添加：KaTeX 经常使用这个属性来辅助无障碍访问
      ],
      ALLOW_DATA_ATTR: true,
      // 强制保留标题标签的 id 属性
      ADD_ATTR: ['id'],
    });

    return { __html: cleanHtml };
  } catch (error) {
    console.error('Markdown 渲染失败:', error);
    return { __html: '<p>内容渲染失败</p>' };
  }
}

/**
 * 从 Markdown 内容中提取摘要
 * @param {string} markdown - Markdown 内容
 * @param {number} length - 摘要长度（字符数）
 * @returns {string} 摘要文本
 */
export function extractExcerpt(markdown, length = 200) {
  if (!markdown) return '';

  // 移除 Markdown 语法标记
  const plainText = markdown
    .replace(/#{1,6}\s+/g, '') // 标题
    .replace(/\*\*.*?\*\*/g, '') // 粗体
    .replace(/\*.*?\*/g, '') // 斜体
    .replace(/`.*?`/g, '') // 行内代码
    .replace(/!\[.*?\]\(.*?\)/g, '') // 图片
    .replace(/\[.*?\]\(.*?\)/g, '') // 链接
    .replace(/>\s+/g, '') // 引用
    .replace(/\n+/g, ' ') // 换行
    .trim();

  // 截取指定长度
  if (plainText.length <= length) {
    return plainText;
  }

  return plainText.slice(0, length) + '...';
}

/**
 * 从 Markdown 内容中提取标题列表（用于生成目录）
 * @param {string} markdown - Markdown 内容
 * @returns {Array} 标题数组 { id, text, level }
 */
export function extractHeadings(markdown) {
  if (!markdown) return [];

  const headingRegex = /^(#{1,3})\s+(.+)$/gm;
  const headings = [];
  let match;

  while ((match = headingRegex.exec(markdown)) !== null) {
    const level = match[1].length;
    const text = match[2].trim();
    const id = text
      .toLowerCase()
      .replace(/\s+/g, '-')
      .replace(/[^\w\-\u4e00-\u9fa5]/g, '');

    headings.push({ id, text, level });
  }

  return headings;
}

/**
 * 估算阅读时间
 * @param {string} markdown - Markdown 内容
 * @param {number} wordsPerMinute - 每分钟阅读字数（默认 200）
 * @returns {number} 阅读时间（分钟）
 */
export function estimateReadingTime(markdown, wordsPerMinute = 200) {
  if (!markdown) return 0;

  // 统计中文字符数（每个汉字算一个词）
  const chineseChars = (markdown.match(/[\u4e00-\u9fa5]/g) || []).length;

  // 统计英文单词数
  const englishWords = (markdown.match(/[a-zA-Z]+/g) || []).length;

  const totalWords = chineseChars + englishWords;
  const readingTime = Math.ceil(totalWords / wordsPerMinute);

  return Math.max(1, readingTime); // 至少 1 分钟
}

export default {
  renderMarkdown,
  extractExcerpt,
  extractHeadings,
  estimateReadingTime,
};
