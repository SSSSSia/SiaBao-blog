import { fireEvent, render, screen, waitFor } from '@testing-library/react'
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

function edit({ revision = null, article = original, conflict = false } = {}) {
  const writes = []
  vi.stubGlobal('fetch', async (url, options) => {
    const { method, body } = options
    const json = data => Response.json({ code: '200', data })
    if (method === 'GET') return json(url.endsWith('/revision') ? revision : article)
    const payload = body ? JSON.parse(body) : null
    writes.push({ method, url, payload })
    if (conflict) return Response.json({ code: '409', message: '修订稿已变化' }, { status: 409 })
    if (method === 'DELETE') return json(null)
    if (url.endsWith('/revision')) return json({ ...payload, revision_id: 'second' })
    return json({ ...article, ...payload, updated_at: '2026-04-05T00:00:00' })
  })
  render(
    <MemoryRouter initialEntries={['/admin/articles/example/edit']}>
      <UnsavedChangesProvider>
        <Routes>
          <Route path="/admin/articles/:id/edit" element={<ArticleEdit />} />
          <Route path="/admin/articles" element={<h1>管理列表</h1>} />
        </Routes>
      </UnsavedChangesProvider>
    </MemoryRouter>,
  )
  return writes
}

const button = name => screen.getByRole('button', { name })
afterEach(() => vi.unstubAllGlobals())

it('已发布文章可以先存修订，发布时携带最新修订号并保留原发布时间精度', async () => {
  const writes = edit()
  const title = await screen.findByDisplayValue('线上文章')
  fireEvent.change(title, { target: { value: '修订标题' } })
  fireEvent.click(button('保存修订稿'))
  await screen.findByRole('button', { name: '放弃修订稿' })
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
  fireEvent.click(await screen.findByRole('button', { name: '确认放弃' }))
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
