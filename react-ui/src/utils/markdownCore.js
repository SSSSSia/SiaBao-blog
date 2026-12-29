import { marked } from 'marked';

function escapeHtml(text) {
  return String(text).replaceAll('&', '&amp;').replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}

// 预处理 Markdown：处理顺序必须是 提取代码 -> 提取公式 -> 恢复代码
function preprocessMarkdown(markdown) {
  let marker = '@@SIABAO';
  while (markdown.includes(marker)) marker += '_';
  const mathBlocks = [];
  const codeBlocks = [];
  // 先把完整的围栏和行内代码移出正文，避免格式修补和公式替换改写代码原文。
  const protect = original => {
    const placeholder = marker + 'CODE' + codeBlocks.length + '@@';
    codeBlocks.push(original);
    return placeholder;
  };
  const lines = markdown.split('\n');
  const protectedLines = [];
  for (let i = 0; i < lines.length; i++) {
    const start = lines[i].match(/^([ \t]*(?:>[ \t]*)*)(`{3,}|~{3,})/);
    if (!start) {
      protectedLines.push(lines[i]);
      continue;
    }
    const fence = start[2];
    const end = new RegExp('^[ \\t]*' + fence[0] + '{' + fence.length + ',}[ \\t]*$');
    const first = i;
    const quotes = (start[1].match(/>/g) || []).length;
    while (i + 1 < lines.length) {
      const line = lines[i + 1];
      const body = quotes ? line.replace(new RegExp('^(?:[ \\t]*>){' + quotes + '}'), '') : line;
      if (quotes && body === line) break;
      i++;
      if (end.test(body)) break;
    }
    protectedLines.push(protect(lines.slice(first, i + 1).join('\n')));
  }
  let text = protectedLines.join('\n').replace(/(`+)([^\n]*?)\1/g, protect);
  text = fixMalformedTables(autoFixMarkdownGaps(text));

  // 3. 处理块级公式 $$...$$
  text = text.replace(/^\$\$([\s\S]+?)\$\$/gm, (_match, formula) => {
    // 使用 @@ 符号作为占位符边界，避免被 Markdown 解析为粗体
    const placeholder = marker + 'MATH' + mathBlocks.length + '@@';
    mathBlocks.push({ formula: formula.trim(), display: true, raw: _match });
    return placeholder;
  });

  // 4. 处理行内公式 $...$
  text = text.replace(/\$([^$\n]+?)\$/g, (_match, formula) => {
    // 过滤掉日常文本中的纯数字美元符号（如 $100）
    if (/^\d+(\.\d+)?$/.test(formula.trim())) return _match;
    // 使用 @@ 符号作为占位符边界，避免被 Markdown 解析为粗体
    const placeholder = marker + 'MATH' + mathBlocks.length + '@@';
    mathBlocks.push({ formula: formula.trim(), display: false, raw: _match });
    return placeholder;
  });

  // 5. 【CJK 加粗修复】CommonMark 侧翼规则：当加粗内容以标点/符号结尾
  // （如全角括号、%、引号）且闭合 ** 后紧贴 CJK 汉字时，闭合定界符不满足
  // right-flanking，加粗失效、星号原样显示（如 **几率（Odds）**是指）。
  // 此处仅在「完整 **…** 跨度 + 内容以标点/符号结尾 + 后紧跟 CJK」的失效形态
  // 下补一个半角空格；正常形态（闭合前是汉字、后跟标点/空格/行尾）不命中。
  // 注意：必须在恢复代码块之前执行（代码/行内代码已占位保护），避免污染代码；
  // 单星斜体存在同样问题但罕见，暂不处理。
  text = text.replace(
    /(\*\*[^*\n]*?[\p{P}\p{S}]\*\*)(?=[\p{Script=Han}\u3040-\u30ff\uac00-\ud7af])/gu,
    '$1 ',
  );

  // 一次性还原所有代码，避免替换串里的 $ 被解释为正则变量。
  text = text.replace(new RegExp(marker + 'CODE(\\d+)@@', 'g'), (_, i) => codeBlocks[i]);

  return {
    processed: text, // 此时文本包含原始代码块，但数学公式变成了占位符
    mathBlocks,
    marker,
  };
}

// 生成标题 ID
function generateHeadingId(text, headingIds) {
  const baseId = String(text || '')
    .toLowerCase()
    .trim()
    .replace(/\s+/g, '-')
    .replace(/[^\w\-\u4e00-\u9fa5]/g, '');

  // #section-N 专供搜索结果按原文章节序号定位。标题中的数字后缀也可能与去重结果相同。
  const base = baseId || 'heading';
  const slug = /^section(?:-\d+)?$/.test(base) ? `heading-${base}` : base;
  let count = headingIds.get(slug) || 0;
  let id = count ? `${slug}-${count}` : slug;
  while (headingIds.has(id)) id = `${slug}-${++count}`;
  headingIds.set(id, 1);
  headingIds.set(slug, count + 1);
  return id;
}

function resolveImageHref(value) {
  if (!value) return '';
  if (typeof value === 'string') return value.trim();

  if (typeof value === 'object') {
    const candidate =
      value.href?.href ||
      value.href?.url ||
      value.href?.src ||
      value.href ||
      value.url ||
      value.src ||
      '';
    return typeof candidate === 'string' ? candidate.trim() : '';
  }

  return '';
}

function normalizeImageHref(href) {
  if (!href) return '';
  if (
    href.startsWith('/') ||
    href.startsWith('data:') ||
    href.startsWith('http://') ||
    href.startsWith('https://') ||
    href.startsWith('//')
  ) {
    return href;
  }
  return `/${href.replace(/^\.?\//, '')}`;
}


function codeLanguage(value) {
  const name = value?.trim().split(/\s+/)[0].toLowerCase();
  return /^[a-z0-9+_.#-]+$/.test(name || '') ? name : '';
}

function createRenderer(highlight) {
  const headingIds = new Map();
  const renderer = new marked.Renderer();
  renderer.heading = function({ text, depth, tokens }) {
    const id = generateHeadingId(text, headingIds);
    // marked v17 起，heading token 的 text 是未解析的原始拼接文本，
    // 行内语法（行内代码、粗体、链接等）需通过 tokens 走 parseInline 才能渲染
    const content = tokens && this.parser ? this.parser.parseInline(tokens) : text;
    return `<h${depth} id="${id}" data-heading-id="${id}">${content}</h${depth}>\n`;
  };

  renderer.image = function(imageTokenOrHref, legacyTitle, legacyText) {
    const isTokenObject =
      imageTokenOrHref &&
      typeof imageTokenOrHref === 'object' &&
      !Array.isArray(imageTokenOrHref);

    const imageHref = normalizeImageHref(resolveImageHref(imageTokenOrHref));
    const title = isTokenObject ? imageTokenOrHref.title : legacyTitle;
    const text = isTokenObject ? imageTokenOrHref.text : legacyText;

    if (!imageHref) {
      return '';
    }

    const titleAttr = title ? ` title="${escapeHtml(title)}"` : '';
    const altAttr = text ? ` alt="${escapeHtml(text)}"` : ' alt=""';
    return `<img src="${escapeHtml(imageHref)}"${altAttr}${titleAttr} loading="lazy" />`;
  };

  renderer.code = function({ text, lang }) {
    const language = codeLanguage(lang);
    if (language === 'mermaid') {
      // 无脚本页面保留图表源码，交互阅读页再按需加载 Mermaid。
      if (typeof btoa !== 'function') return `<pre>${escapeHtml(text)}</pre>`;
      const encoded = btoa(unescape(encodeURIComponent(text)));
      return `<div class="mermaid-src" data-mermaid-source="${encoded}"><pre>${escapeHtml(text)}</pre></div>`;
    }
    const className = language ? 'hljs language-' + language : 'hljs';
    const content = highlight?.(text, language) ?? escapeHtml(text);
    return `<pre><code class="${className}">${content}</code></pre>`;
  };
  return renderer;
}

/**
 * 修复格式不正确的表格
 * 检测缺少分隔符行的表格并自动添加
 * @param {string} markdown - Markdown 内容
 * @returns {string} 修复后的 Markdown 内容
 */
function fixMalformedTables(markdown) {
  // 分割内容为行
  const lines = markdown.split('\n');
  const result = [];
  let inTable = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const isTableRow = line.includes('|') && line.trim().startsWith('|') && line.trim().endsWith('|');
    const isSeparator = isTableRow && line.includes('---');

    // 如果不是表格行，重置状态
    if (!isTableRow) {
      inTable = false;
      result.push(line);
      continue;
    }

    // 如果是分隔符行，标记我们在表格中
    if (isSeparator) {
      inTable = true;
      result.push(line);
      continue;
    }

    // 如果是普通表格行
    if (inTable) {
      // 已经在表格中，直接添加
      result.push(line);
    } else {
      // 新表格的开始，检查下一行
      result.push(line);
      if (i + 1 < lines.length) {
        const nextLine = lines[i + 1];
        const nextIsTableRow = nextLine.includes('|') && nextLine.trim().startsWith('|') && nextLine.trim().endsWith('|');
        const nextIsSeparator = nextIsTableRow && nextLine.includes('---');

        // 如果下一行是表格数据行（不是分隔符），需要插入分隔符
        if (nextIsTableRow && !nextIsSeparator) {
          // 分析表头，确定列数
          const columns = line.split('|').filter(cell => cell.trim() !== '').length;
          // 生成分隔符行（左对齐）
          const separator = '|' + '---|'.repeat(columns);
          result.push(separator);
          inTable = true;
        }
      }
    }
  }

  return result.join('\n');
}

/**
 * 自动修复 Markdown 格式问题
 * 在块级元素前插入必要的空行
 * @param {string} markdown - Markdown 内容
 * @returns {string} 修复后的 Markdown 内容
 */
function autoFixMarkdownGaps(markdown) {
  if (!markdown) return '';

  // 分割成行进行处理，更精确控制
  const lines = markdown.split('\n');
  const result = [];

  let inTable = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmedLine = line.trim();

    // 检测表格状态
    const isTableRow = /^\|.*\|$/.test(trimmedLine);
    if (isTableRow) {
      if (!inTable) {
        // 这是表格的第一行
        const prevLine = i > 0 ? lines[i - 1] : '';
        const prevLineIsContent = prevLine.trim() !== '';

        if (prevLineIsContent) {
          result.push('');
        }
        inTable = true;
      }
      result.push(line);
      continue;
    }

    // 非表格行，结束表格状态
    inTable = false;

    // 检查当前行是否是其他块级元素开始
    const isHeading = /^#{1,6}\s/.test(trimmedLine);
    const isListStart = /^[*\-+] |\d+\. /.test(trimmedLine);
    const isBlockquote = /^>/.test(trimmedLine);

    // 检查上一行是否是空行
    const prevLine = i > 0 ? lines[i - 1] : '';
    const prevLineIsContent = prevLine.trim() !== '';
    const prevLineIsBlockquote = prevLine.trim().startsWith('>');

    // 如果当前行是块级元素开始，且上一行有内容但没有空行，插入空行
    // 注意：连续的引用行（>）之间不应插入空行，否则会拆分为多个独立引用块
    if ((isHeading || isListStart || (isBlockquote && !prevLineIsBlockquote)) && prevLineIsContent) {
      result.push('');
    }

    result.push(line);
  }

  let text = result.join('\n');

  // 清理多余的空行（超过 2 个连续空行的压缩为 2 个）
  text = text.replace(/\n{3,}/g, '\n\n');

  return text;
}

// 词法分析只做一次。每次渲染独立分配标题编号，避免并发预览互相影响。
// 这里返回的是待清理 HTML，必须经调用端的消毒器处理才能插入页面。
export function compileMarkdown(markdown) {
  const { processed, mathBlocks, marker } = preprocessMarkdown(markdown);
  const options = { breaks: true, gfm: true };
  const tokens = marked.lexer(processed, options);
  const languages = new Set();
  marked.walkTokens(tokens, token => {
    if (token.type !== 'code') return;
    const name = codeLanguage(token.lang);
    if (name && !['mermaid', 'text', 'plaintext', 'txt'].includes(name)) languages.add(name);
  });
  return {
    languages,
    hasMath: mathBlocks.length > 0,
    render({ highlight, renderMath } = {}) {
      const html = marked.parser(tokens, { ...options, renderer: createRenderer(highlight) });
      if (!mathBlocks.length) return html;
      return html.replace(new RegExp(marker + 'MATH(\\d+)@@', 'g'), (_, i) => {
        const { formula, display, raw } = mathBlocks[i];
        return renderMath?.(formula, display) ?? escapeHtml(raw);
      });
    },
  };
}
