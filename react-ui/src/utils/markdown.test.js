import { describe, it, expect } from 'vitest';
import { renderMarkdown } from './markdown';

describe('renderMarkdown — 标题中的行内语法', () => {
  it('同名标题、带后缀标题和搜索编号各有独立且可重复生成的锚点', async () => {
    const markdown = '## 中文\n\n## 中文\n\n## 中文-1\n\n#### section-1\n\n###### 中文';
    for (let i = 0; i < 2; i++) {
      const doc = new DOMParser().parseFromString((await renderMarkdown(markdown)).__html, 'text/html');
      const ids = [...doc.querySelectorAll('h2, h4, h6')].map(node => node.id);
      expect(ids.slice(0, 2)).toEqual(['中文', '中文-1']);
      expect(new Set(ids).size).toBe(5);
      expect(ids).not.toContain('section-1');
    }
  });

  it('标题里的行内代码应渲染为 <code>', async () => {
    const html = (await renderMarkdown('# 标题 `代码` 测试')).__html;
    expect(html).toContain('<h1');
    expect(html).toContain('<code>代码</code>');
  });

  it('标题里的粗体/斜体/链接也应渲染', async () => {
    const html = (await renderMarkdown('## H2 **粗** *斜* [链接](https://x.com)')).__html;
    expect(html).toContain('<strong>粗</strong>');
    expect(html).toContain('<em>斜</em>');
    expect(html).toContain('<a href="https://x.com">');
  });

  it('普通标题仍正确渲染并带 id', async () => {
    const html = (await renderMarkdown('# 普通标题')).__html;
    expect(html).toContain('<h1');
    expect(html).toContain('普通标题</h1>');
  });
});

describe('renderMarkdown — CJK 加粗侧翼修复', () => {
  it('加粗以全角括号结尾且后紧贴汉字时应补空格正常加粗', async () => {
    const html = (await renderMarkdown('**几率（Odds）**是指成功概率与失败概率之比。')).__html;
    expect(html).toContain('<strong>几率（Odds）</strong>');
    expect(html).not.toContain('**几率');
  });

  it('加粗以符号/引号结尾同理（% 与全角引号）', async () => {
    const html = (await renderMarkdown('**90%**的用户')).__html;
    expect(html).toContain('<strong>90%</strong>');
    const html2 = (await renderMarkdown('**“证据”**理论')).__html;
    expect(html2).toContain('<strong>“证据”</strong>');
  });

  it('本就正常的形态不受影响', async () => {
    // 闭合 ** 前是汉字 → 无需修复
    const html = (await renderMarkdown('**几率**是指两者之比。')).__html;
    expect(html).toContain('<strong>几率</strong>是指');
    // 外层全角括号包裹
    const html2 = (await renderMarkdown('（**几率**）是关键')).__html;
    expect(html2).toContain('（<strong>几率</strong>）是关键');
    // 闭合 ** 后跟标点
    const html3 = (await renderMarkdown('**几率（Odds）**：核心概念')).__html;
    expect(html3).toContain('<strong>几率（Odds）</strong>：');
  });

  it('修复不污染代码块内容', async () => {
    const md = '正文 **x）**是 加粗。\n\n```\nconst s = "**a）**是"\n```\n';
    const html = (await renderMarkdown(md)).__html;
    // 正文加粗被修复
    expect(html).toContain('<strong>x）</strong>');
    // 代码块内容原样保留（不插入空格）
    expect(html).toContain('**a）**是');
  });
});

describe('按内容加载正文增强', () => {
  const render = async source => new DOMParser().parseFromString((await renderMarkdown(source)).__html, 'text/html')

  it('保留语言别名的高亮，未知或未声明语言严格按纯文本展示', async () => {
    const code = 'const x = "<b> & $n$";'
    const doc = await render(['js', 'myunknown', ''].map(lang => '```' + lang + '\n' + code + '\n```').join('\n\n'))
    const [js, unknown, plain] = doc.querySelectorAll('pre code')
    expect(js.querySelector('.hljs-keyword').textContent).toBe('const')
    for (const node of [unknown, plain]) {
      expect(node.textContent).toBe(code)
      expect(node.childElementCount).toBe(0)
    }
    expect(doc.querySelector('.katex')).toBeNull()
  })

  it('公式只作用于正文，保护波浪线、反引号和代码块里的表格原文', async () => {
    const code = '$n$\n| a | b |\n| c | d |'
    const doc = await render('~~~text\n' + code + '\n~~~\n\n`$c$`\n\n$x^2$\n\n$$y^3$$')
    expect(doc.querySelector('pre code').textContent).toBe(code)
    expect(doc.querySelector('p code').textContent).toBe('$c$')
    expect(doc.querySelectorAll('.katex')).toHaveLength(2)
    expect(doc.querySelector('.katex-display')).not.toBeNull()
  })

  it('不保留内联事件属性，保留安全的图片与链接', async () => {
    const doc = await render('![图](/public/test.svg)\n\n<img src="/public/a.png" onerror="alert(0)">\n\n[链接](/articles/a)')
    expect(doc.querySelectorAll('img')).toHaveLength(2)
    expect(doc.querySelector('[onerror]')).toBeNull()
    expect(doc.querySelector('a').getAttribute('href')).toBe('/articles/a')
  })

  it('并发解析的标题编号独立，保留引用与图表源码', async () => {
    const docs = await Promise.all(['python', 'rust'].map(lang =>
      render('## 示例\n\n> 一\n> 二\n\n```' + lang + '\nx\n```\n\n```mermaid\ngraph LR\nA-->B\n```')))
    for (const doc of docs) {
      expect(doc.querySelector('h2').id).toBe('示例')
      expect(doc.querySelectorAll('blockquote')).toHaveLength(1)
      expect(doc.querySelector('.mermaid-src').textContent).toContain('A-->B')
      expect(atob(doc.querySelector('.mermaid-src').dataset.mermaidSource)).toBe('graph LR\nA-->B')
    }
  })
})
