import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Routes, Route } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import { UnsavedChangesProvider } from '../../providers/UnsavedChangesProvider'
import ArticleEdit from './ArticleEdit'

const original = {
  id: 'example', slug: 'article', title: '线上文章', status: 'published',
  content: '这是原文，读者仍然应该可以看到。', excerpt: '旧摘要', category: '开发',
  tags: ['React'], published_at: '2026-02-01T00:10:35Z', updated_at: '2026-03-04T10:00:00',
}
const saved = {
  title: '修订标题', content: '这是保存在服务端的最新修订内容。', category: '开发',
  tags: ['React'], excerpt: '新摘要', published_at: original.published_at,
  revision_id: 'first', base_updated_at: original.updated_at,
}

function edit({ revision = null, article = original, conflict = false, create = false } = {}) {
  const writes = []
  vi.stubGlobal('fetch', async (url, options) => {
    const { method, body } = options
    const json = data => Response.json({ code: '200', data })
    if (url.startsWith('/api/articles?')) return json({ articles: [original, { ...original, id: 'next', title: '检索实践', public_path: '/posts/search' }], total: 2 })
    if (url.endsWith('/history')) return json([{ id: 'old', title: '历史标题', kind: 'draft', saved_at: original.updated_at }])
    if (url.endsWith('/history/old')) return json({ ...original, title: '历史标题', content: '历史正文' })
    if (method === 'GET') return json(url.endsWith('/revision') ? revision : article)
    const payload = body ? JSON.parse(body) : null
    writes.push({ method, url, payload })
    if (conflict) return Response.json({ code: '409', message: '修订稿已变化' }, { status: 409 })
    if (method === 'DELETE') return json(null)
    if (url.endsWith('/revision')) return json({ ...payload, revision_id: 'second' })
    return json({ ...article, ...payload, updated_at: '2026-04-05T00:00:00' })
  })
  render(
    <MemoryRouter initialEntries={[create ? '/admin/articles/new' : '/admin/articles/example/edit']}>
      <UnsavedChangesProvider>
        <Routes>
          <Route path="/admin/articles/new" element={<ArticleEdit />} />
          <Route path="/admin/articles/:id/edit" element={<ArticleEdit />} />
          <Route path="/admin/articles" element={<h1>管理列表</h1>} />
        </Routes>
      </UnsavedChangesProvider>
    </MemoryRouter>,
  )
  return writes
}

// 只核对目标按钮的可访问名称，避免 jsdom 在每次点击时计算整套编辑器工具栏的样式。
const button = name => {
  const element = screen.queryByLabelText(name, { selector: 'button' }) ??
    screen.getByText(name, { selector: 'button' })
  expect(element).toHaveAccessibleName(name)
  return element
}
const findButton = name => waitFor(() => button(name))
afterEach(() => {
  cleanup()
  localStorage.clear()
  vi.unstubAllGlobals()
})

it('已发布文章可以先存修订，发布时携带最新修订号并保留原发布时间精度', async () => {
  const writes = edit()
  const title = await screen.findByDisplayValue('线上文章')
  fireEvent.change(title, { target: { value: '修订标题' } })
  fireEvent.click(button('保存修订稿'))
  await findButton('放弃修订稿')
  expect(writes).toHaveLength(1)
  expect(writes[0]).toMatchObject({
    url: '/api/articles/example/revision', method: 'PUT',
    payload: { title: '修订标题', base_updated_at: original.updated_at },
  })
  expect(writes[0].payload).not.toHaveProperty('status')
  expect(screen.queryByText(/有未保存的更改/)).not.toBeInTheDocument()
  fireEvent.click(button('发布更新'))
  await screen.findByText('管理列表')
  expect(writes[1]).toMatchObject({
    url: '/api/articles/example', method: 'PUT',
    payload: { status: 'published', revision_id: 'second', published_at: original.published_at },
  })
})

it('重新进入时继续编辑已存修订，明确确认放弃后恢复线上正文', async () => {
  const writes = edit({ revision: saved })
  await screen.findByDisplayValue(saved.content)
  fireEvent.click(button('放弃修订稿'))
  expect(writes).toHaveLength(0)
  fireEvent.click(await findButton('确认放弃'))
  await screen.findByDisplayValue(original.content)
  expect(writes).toEqual([{ method: 'DELETE', url: '/api/articles/example/revision?revision_id=first', payload: null }])
})

it('版本冲突保留未保存输入，不跳离编辑页', async () => {
  edit({ revision: saved, conflict: true })
  const title = await screen.findByDisplayValue(saved.title)
  fireEvent.change(title, { target: { value: '还没发布的新标题' } })
  fireEvent.click(button('发布更新'))
  expect(await screen.findByRole('alert')).toHaveTextContent('修订稿已变化')
  expect(title).toHaveValue('还没发布的新标题')
  expect(screen.getByText(/有未保存的更改/)).toBeInTheDocument()
})

it('未发布文章沿用草稿保存，后续保存使用服务端新版本', async () => {
  const writes = edit({ article: { ...original, status: 'draft' } })
  const title = await screen.findByDisplayValue(original.title)
  fireEvent.change(title, { target: { value: '原来的草稿' } })
  fireEvent.click(button('保存草稿'))
  await waitFor(() => expect(button('保存草稿')).toBeEnabled())
  expect(writes[0]).toMatchObject({ url: '/api/articles/example', payload: { status: 'draft' } })
  fireEvent.click(button('发布'))
  await screen.findByText('管理列表')
  expect(writes[1].payload.base_updated_at).toBe('2026-04-05T00:00:00')
})

it('刷新后可比较并恢复本机未提交内容，不写入服务器，保存成功后清理本机副本', async () => {
  const writes = edit()
  fireEvent.change(await screen.findByDisplayValue(original.content), { target: { value: '本机断网时写的笔记' } })
  fireEvent(window, new Event('pagehide'))
  cleanup()
  expect(writes).toEqual([])
  const second = edit()
  await screen.findByText(/发现本机草稿/)
  expect(screen.getByDisplayValue(original.content)).toBeInTheDocument()
  fireEvent.click(button('查看本机草稿'))
  fireEvent.click(await findButton('恢复到编辑区'))
  fireEvent.click(await findButton('确认恢复'))
  await screen.findByDisplayValue('本机断网时写的笔记')
  expect(second).toEqual([])
  fireEvent.click(button('保存修订稿'))
  await findButton('放弃修订稿')
  cleanup()
  edit()
  await screen.findByDisplayValue(original.content)
  expect(screen.queryByText(/发现本机草稿/)).not.toBeInTheDocument()
})

it('本机存档与新修订冲突时给出提示，不覆盖较新内容', async () => {
  edit()
  fireEvent.change(await screen.findByDisplayValue(original.title), { target: { value: '离线标题' } })
  fireEvent(window, new Event('pagehide'))
  cleanup()
  const writes = edit({ revision: saved })
  expect(await screen.findByText(/服务器版本已变化/)).toBeInTheDocument()
  expect(screen.getByDisplayValue(saved.title)).toBeInTheDocument()
  expect(writes).toEqual([])
})

it('历史版本可以比较和载入，发布前保留当前修订号', async () => {
  const writes = edit({ revision: saved })
  await screen.findByDisplayValue(saved.content)
  fireEvent.click(button('历史版本'))
  fireEvent.click(await findButton(/历史标题/))
  expect(await screen.findByText(/历史正文/)).toBeInTheDocument()
  expect(screen.queryByText(/Invalid Date/)).not.toBeInTheDocument()
  fireEvent.click(button('恢复到编辑区'))
  fireEvent.click(await findButton('确认恢复'))
  expect(await screen.findByDisplayValue('历史标题')).toBeInTheDocument()
  expect(writes).toEqual([])
  fireEvent.click(button('保存修订稿'))
  await waitFor(() => expect(writes[0].payload.revision_id).toBe('first'))
})

it('短笔记无需分类标签也能保存草稿，发布仍需补全', async () => {
  const writes = edit({ article: { ...original, status: 'draft', content: '速记', category: '', tags: [] } })
  await screen.findByDisplayValue('速记')
  fireEvent.click(button('保存草稿'))
  await waitFor(() => expect(writes).toHaveLength(1))
  await waitFor(() => expect(button('发布')).toBeEnabled())
  fireEvent.click(button('发布'))
  expect(writes).toHaveLength(1)
})

it('其他标签页写入时保留当前编辑内容，存储已满时报告未保存', async () => {
  const writes = edit()
  const title = await screen.findByDisplayValue(original.title)
  fireEvent.change(title, { target: { value: '窗口甲' } })
  const key = 'siabao.editor.v1.post:example.other'
  fireEvent(window, new StorageEvent('storage', { key }))
  expect(await screen.findByText(/另一标签页也在修改/)).toBeInTheDocument()
  const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('存储已满') })
  try {
    fireEvent(window, new Event('pagehide'))
    expect(await screen.findByText(/存储不可用/)).toBeInTheDocument()
    expect(title).toHaveValue('窗口甲')
    expect(writes).toEqual([])
  } finally {
    spy.mockRestore()
  }
})

it('写作模式保留编辑区，按大纲跳转，忽略代码中的标题并插入站内链接', async () => {
  edit()
  const area = await screen.findByDisplayValue(original.content)
  const body = '# 入门\n\n~~~markdown\n## 示例\n~~~\n\n## 原理\n\n'
  fireEvent.change(area, { target: { value: body } })
  fireEvent.click(button('全屏写作'))
  expect(button('退出全屏')).toBeVisible()
  fireEvent.click(button('大纲'))
  expect(screen.queryByText('示例', { selector: 'button' })).toBeNull()
  fireEvent.click(button('原理'))
  expect(area.selectionStart).toBe(body.indexOf('## 原理'))
  fireEvent.click(button('显示预览'))
  expect(area).toBeVisible()
  expect(await screen.findByRole('heading', { name: '原理' })).toBeInTheDocument()
  fireEvent.change(area, { target: { value: body + '[[检索' } })
  fireEvent.click(await screen.findByRole('option', { name: '检索实践' }))
  expect(area).toHaveValue(body + '[检索实践](/posts/search)')
  expect(screen.getByText(/分钟阅读/)).toBeInTheDocument()
  fireEvent.keyDown(area, { key: 'Escape' })
  expect(button('全屏写作')).toBeInTheDocument()
})

it('发布前集中检查同名标题、摘要、失效图片和文章链接，忽略代码示例', async () => {
  const writes = edit()
  fireEvent.change(await screen.findByDisplayValue(original.title), { target: { value: '检索实践' } })
  fireEvent.change(screen.getByDisplayValue(original.excerpt), { target: { value: '' } })
  fireEvent.change(screen.getByDisplayValue(original.content), { target: { value:
    '[不存在](/articles/lost)\n\n![缺图](/public/uploads/lost.png)\n\n~~~\n[举例](/posts/code)\n~~~' } })
  fireEvent.click(button('发布更新'))
  await screen.findByText(/已有同名文章/)
  expect(screen.getByText(/尚未填写摘要/)).toBeVisible()
  expect(screen.getByText(/文章链接.*lost/)).toBeVisible()
  expect(screen.getByText(/图片.*lost.png/)).toBeVisible()
  expect(screen.queryByText(/文章链接.*code/)).toBeNull()
  expect(writes.filter(w => w.method === 'PUT')).toHaveLength(0)
  fireEvent.click(button('仍然发布'))
  await screen.findByText('管理列表')
  expect(writes.filter(w => w.method === 'PUT')).toHaveLength(1)
})

it('另一窗口恢复并保存后，活跃窗口的未提交原稿仍可刷新恢复', async () => {
  edit()
  const value = '窗口甲的原始未发布内容'
  fireEvent.change(await screen.findByDisplayValue(original.content), { target: { value } })
  fireEvent(window, new Event('pagehide'))
  const key = Object.keys(localStorage).find(k => k.startsWith('siabao.editor.v1.post:example.'))
  const oldValue = localStorage.getItem(key)
  localStorage.removeItem(key)
  fireEvent(window, new StorageEvent('storage', { key, oldValue, newValue: null }))
  expect(JSON.parse(localStorage.getItem(key))?.form.content).toBe(value)
  cleanup()
  edit()
  await screen.findByText(/发现本机草稿/)
  fireEvent.click(button('查看本机草稿'))
  expect(await screen.findByText(new RegExp(value))).toBeVisible()
})

it('图片上传到插入完成前阻止保存、快捷键和发布，提交的正文包含图片', async () => {
  const writes = edit()
  const area = await screen.findByDisplayValue(original.content)
  const previous = globalThis.fetch
  let finish
  const uploading = new Promise(resolve => { finish = resolve })
  vi.stubGlobal('fetch', (url, options) => url === '/api/upload/image' ? uploading : previous(url, options))
  const file = new File(['a'], 'demo.png', { type: 'image/png' })
  fireEvent.change(document.querySelector('input[type=file]'), { target: { files: [file] } })
  await screen.findByText('正在上传图片…')
  expect(button('保存修订稿')).toBeDisabled()
  expect(button('发布更新')).toBeDisabled()
  fireEvent.keyDown(area, { key: 's', ctrlKey: true })
  expect(writes).toEqual([])
  finish(Response.json({ code: '200', data: { url: '/public/uploads/example/ok.png' } }))
  await waitFor(() => expect(area.value).toContain('/public/uploads/example/ok.png'))
  fireEvent.click(button('保存修订稿'))
  await waitFor(() => expect(writes[0].payload.content).toContain('/public/uploads/example/ok.png'))
})

it('空标题速记使用当前新建会话的唯一标识，保存失败时保留正文和错误说明', async () => {
  const writes = edit({ create: true, conflict: true })
  fireEvent.change(document.getElementById('content'), { target: { value: '临时记一笔' } })
  fireEvent.click(button('保存草稿'))
  await waitFor(() => expect(writes).toHaveLength(1))
  expect(writes[0].payload.slug).toEqual(writes[0].payload.temp_article_id)
  expect(await screen.findByRole('alert')).toHaveTextContent('修订稿已变化')
  expect(screen.getByDisplayValue('临时记一笔')).toBeInTheDocument()
})
