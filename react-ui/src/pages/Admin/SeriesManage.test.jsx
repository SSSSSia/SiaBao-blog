import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { seriesApi } from '../../api/series'
import { UnsavedChangesProvider } from '../../providers/UnsavedChangesProvider'
import SeriesManage from './SeriesManage'

vi.mock('../../utils/confirmDialog.jsx', () => ({ confirm: (message, action) => action() }))
const group = { title: '机器学习', slug: 'ml', cover: '', description: '', article_ids: ['a'], published: false }
const available = [{ id: 'a', title: '索引', category: 'RAG' }, { id: 'b', title: '查询', category: 'RAG' }]

function open(series = [group]) {
  vi.spyOn(seriesApi, 'getAdmin').mockResolvedValue({ version: 'v1', series, available_articles: available })
  let revision = 1
  const save = vi.spyOn(seriesApi, 'saveAdmin').mockImplementation(async data => ({
    ...data, version: 'v' + (++revision),
  }))
  render(<MemoryRouter><UnsavedChangesProvider><SeriesManage /></UnsavedChangesProvider></MemoryRouter>)
  return save
}

function click(name) {
  const button = screen.queryByLabelText(name, { selector: 'button' }) ||
    screen.getByText(name, { selector: 'button' })
  fireEvent.click(button)
}
const fill = (name, value) => fireEvent.change(screen.getByLabelText(name), { target: { value } })
afterEach(() => vi.restoreAllMocks())

it('新建后单独存草稿，允许跨专栏添加和排序；发布、下线均按最新版本更新', async () => {
  const save = open()
  await screen.findByDisplayValue('机器学习')
  click('新建专栏')
  fill('专栏名称', '检索')
  fill('链接标识', 'retrieval')
  click('添加 索引')
  click('添加 查询')
  click('上移 查询')
  click('保存草稿')
  // 以界面收到保存结果为准，避免在请求刚发出时就触发下一步。
  await screen.findByText('草稿已保存')
  expect(save).toHaveBeenCalledTimes(1)
  const draft = { ...group, title: '检索', slug: 'retrieval', article_ids: ['b', 'a'] }
  expect(save.mock.calls[0][0]).toEqual({ version: 'v1', series: [group, draft] })
  click('发布专栏')
  await screen.findByText('专栏已发布')
  expect(save.mock.calls[1][0]).toEqual({ version: 'v2', series: [group, { ...draft, published: true }] })
  click('下线专栏')
  await screen.findByText('专栏已下线')
  expect(save.mock.calls[2][0]).toEqual({ version: 'v3', series: [group, draft] })
})

it('空专栏允许做草稿，拒绝发布及重复链接', async () => {
  const save = open()
  await screen.findByDisplayValue('机器学习')
  click('新建专栏')
  fill('专栏名称', '另一个')
  fill('链接标识', 'ml')
  click('保存草稿')
  expect(screen.getByRole('alert')).toHaveTextContent('链接标识已被占用')
  fill('链接标识', 'new')
  click('发布专栏')
  expect(screen.getByRole('alert')).toHaveTextContent('请先添加文章')
  expect(save).not.toHaveBeenCalled()
})

it('冲突保留当前编辑，重排专栏不影响其他专栏的发布状态', async () => {
  const second = { ...group, slug: 'rag', title: '检索', published: true }
  const save = open([group, second]).mockRejectedValue({ status: 409 })
  await screen.findByDisplayValue('机器学习')
  fill('专栏名称', '改名')
  click('下移专栏')
  click('保存草稿')
  expect(await screen.findByRole('alert')).toHaveTextContent('其他页面')
  expect(screen.getByLabelText('专栏名称')).toHaveValue('改名')
  expect(save.mock.calls[0][0].series).toEqual([second, { ...group, title: '改名' }])
})

it('删除仅移除专栏配置，删除最后一栏后可以重新创建', async () => {
  const save = open()
  await screen.findByDisplayValue('机器学习')
  click('删除专栏')
  await screen.findByText('尚未创建专栏')
  expect(save).toHaveBeenCalledWith({ version: 'v1', series: [] })
  click('新建专栏')
  expect(screen.getByLabelText('专栏名称')).toHaveValue('')
})
