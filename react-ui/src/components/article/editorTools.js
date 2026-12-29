// 记录源码偏移，标题重复时也能跳到正确位置。跳过反引号与波浪号围栏。
export function outlineOf(source) {
  const headings = []
  let fence = null, offset = 0
  for (const line of source.split('\n')) {
    const marker = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/)
    if (fence) {
      if (marker && marker[1].startsWith(fence) && !marker[2].trim()) fence = null
    } else if (marker) {
      fence = marker[1]
    } else {
      const match = line.match(/^ {0,3}(#{1,6})[ \t]+(.+?)\s*$/)
      if (match) headings.push({ offset, level: match[1].length, text: match[2].replace(/\s+#+$/, '') })
    }
    offset += line.length + 1
  }
  return { headings, fence }
}

export function linkQuery(source, cursor) {
  const line = source.slice(Math.max(0, cursor - 100), cursor).split('\n').pop()
  const match = line.match(/\[\[([^[\]]*)$/)
  if (!match || (line.slice(0, match.index).match(/`/g) || []).length % 2) return null
  if (outlineOf(source.slice(0, cursor)).fence) return null
  return { start: cursor - match[0].length, end: cursor, query: match[1].trim().toLowerCase() }
}

export function goToOffset(area, offset) {
  area.focus({ preventScroll: true })
  area.setSelectionRange(offset, offset)
  // 同字体与宽度测量已换行文本，高度不受段落中长行影响。
  const mirror = document.createElement('div')
  const styles = getComputedStyle(area)
  Object.assign(mirror.style, {
    position: 'absolute', visibility: 'hidden', pointerEvents: 'none', whiteSpace: 'pre-wrap',
    overflowWrap: 'break-word', left: '0', top: '0', font: styles.font,
    lineHeight: styles.lineHeight, padding: styles.padding, width: area.clientWidth + 'px', boxSizing: 'border-box',
  })
  mirror.textContent = area.value.slice(0, offset) + ' '
  document.body.append(mirror)
  area.scrollTop = Math.max(0, mirror.offsetHeight - 80)
  mirror.remove()
}

export function syncPosition(from, to) {
  if (!from || !to || from.scrollHeight <= from.clientHeight) return
  const ratio = from.scrollTop / (from.scrollHeight - from.clientHeight)
  const target = Math.round(ratio * (to.scrollHeight - to.clientHeight))
  if (Math.abs(to.scrollTop - target) > 1) to.scrollTop = target
}
