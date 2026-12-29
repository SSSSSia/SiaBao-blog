import katex from 'katex'
import 'katex/dist/katex.min.css'

// 处理数学公式的辅助函数
export function renderMath(text, displayMode = false) {
  try {
    return katex.renderToString(text, {
      throwOnError: false,
      displayMode: displayMode,
      strict: false,
      output: 'html', // 使用 HTML 输出而不是 MathML
      fleqn: false, // 不使用左对齐公式
      leqno: false, // 不使用左对齐编号
      font: 'mathrm', // 使用数学字体
      macros: {
        // 自定义宏
        "\\RR": "\\mathbb{R}",
        "\\NN": "\\mathbb{N}",
        "\\ZZ": "\\mathbb{Z}",
        "\\CC": "\\mathbb{C}",
      },
    });
  } catch (error) {
    console.error('KaTeX 渲染失败:', error);
    return null;
  }
}
