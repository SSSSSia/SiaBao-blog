import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { seriesApi } from '../../api/series'
import { UnsavedChangesProvider } from '../../providers/UnsavedChangesProvider'
import { confirm } from '../../utils/confirmDialog'
import SeriesManage from './SeriesManage'

vi.mock('../../utils/confirmDialog.jsx', () => ({ confirm: vi.fn((message, action) => action()) }))
const group = { title: '机器学习', slug: 'ml', cover: '', description: '', article_ids: ['a'], published: false }
const available = [{ id: 'a', title: '索引', category: 'RAG' }, { id: 'b', title: '查询', category: 'RAG' }]

function open(series = [group]) {
  vi.spyOn(seriesApi, 'getAdmin').mockResolvedValue({ version: 'v1', series, available_articles: available })
  let revision = 1
  const save = vi.spyOn(seriesApi, 'saveAdmin').mockImplementation(async data => ({
    ...data, version: 'v' + (++revision),
  }))
  render(<MemoryRouter initialEntries={['/admin/series']}>
    <UnsavedChangesProvider><SeriesManage /></UnsavedChangesProvider>
  </MemoryRouter>)
  return save
}

function click(name) {
  const button = screen.queryByLabelText(name, { selector: 'button' }) ||
    screen.getByText(name, { selector: 'button' })
  fireEvent.click(button)
}
function operation(name) {
  const toolbar = screen.getByRole('group', { name: '专栏操作' })
  return within(toolbar).getByRole('button', { name })
}
const fill = (name, value) => fireEvent.change(screen.getByLabelText(name), { target: { value } })
afterEach(() => {
  vi.mocked(confirm).mockClear()
  vi.restoreAllMocks()
})

it('切换专栏只更新编辑内容，不把编辑框滚到页面顶部', async () => {
  const save = open([group, { ...group, slug: 'rust', title: 'Rust 学习笔记' }])
  const nav = await screen.findByRole('navigation', { name: '专栏列表' })
  const editor = screen.getByLabelText('专栏名称').closest('.sm-editor')
  editor.scrollIntoView = vi.fn()
  const rust = screen.getByRole('button', { name: /Rust 学习笔记/ })
  rust.focus()
  fireEvent.click(rust)
  await new Promise(resolve => requestAnimationFrame(resolve))
  expect(screen.getByLabelText('专栏名称')).toHaveValue('Rust 学习笔记')
  expect(nav.querySelector('[aria-current]')).toBe(rust)
  expect(rust).toHaveFocus()
  expect(editor.scrollIntoView).not.toHaveBeenCalled()
  expect(save).not.toHaveBeenCalled()
})

it('选中背景随专栏位置和尺寸变化，切换和排序时复用同一个滑块', async () => {
  open([group, { ...group, slug: 'rust', title: 'Rust 学习笔记' }])
  const nav = await screen.findByRole('navigation', { name: '专栏列表' })
  const marker = nav.querySelector('.selection-indicator')
  expect(marker).toHaveAttribute('aria-hidden', 'true')
  const [first, second] = nav.querySelectorAll('button')
  Object.defineProperties(second, {
    offsetTop: { value: 98 }, offsetWidth: { value: 220 }, offsetHeight: { value: 76 },
  })
  fireEvent.click(second)
  expect(marker.style.transform).toBe('translate(0px, 98px)')
  expect(marker.style.width).toBe('220px')
  expect(marker.style.height).toBe('76px')
  click('上移专栏')
  expect(nav.querySelector('[aria-current]')).toBe(first)
  expect(nav.querySelector('.selection-indicator')).toBe(marker)
  expect(marker.style.transform).toBe('translate(0px, 0px)')
})

it('窄屏只横向滚动专栏列表，刚好露出选中项', async () => {
  open([group, { ...group, slug: 'rust', title: 'Rust 学习笔记' }])
  const nav = await screen.findByRole('navigation', { name: '专栏列表' })
  const [first, second] = nav.querySelectorAll('button')
  Object.defineProperties(nav, { clientWidth: { value: 230 }, scrollWidth: { value: 288 } })
  Object.defineProperties(second, { offsetLeft: { value: 148 }, offsetWidth: { value: 140 } })
  fireEvent.click(second)
  expect(nav.scrollLeft).toBe(58)
  fireEvent.click(first)
  expect(nav.scrollLeft).toBe(0)
})

it('新建后单独存草稿，允许跨专栏添加和排序；发布、下线均按最新版本更新', async () => {
  const save = open()
  await screen.findByDisplayValue('机器学习')
  click('新建专栏')
  expect(screen.queryByText('删除专栏', { selector: 'button' })).toBeNull()
  fill('专栏名称', '检索')
  fill('链接标识', 'retrieval')
  click('添加 索引')
  click('添加 查询')
  click('上移 查询')
  fireEvent.click(operation('保存草稿'))
  // 以界面收到保存结果为准，避免在请求刚发出时就触发下一步。
  await screen.findByText('草稿已保存')
  expect(save).toHaveBeenCalledTimes(1)
  const draft = { ...group, title: '检索', slug: 'retrieval', article_ids: ['b', 'a'] }
  expect(save.mock.calls[0][0]).toEqual({ version: 'v1', series: [group, draft] })
  expect(screen.getByRole('group', { name: '专栏操作' })).not.toContainElement(screen.getByText('删除专栏'))
  fireEvent.click(operation('发布专栏'))
  await screen.findByText('专栏已发布')
  expect(save.mock.calls[1][0]).toEqual({ version: 'v2', series: [group, { ...draft, published: true }] })
  fireEvent.click(operation('下线专栏'))
  await screen.findByText('专栏已下线')
  expect(save.mock.calls[2][0]).toEqual({ version: 'v3', series: [group, draft] })
})

it('取消发布保留草稿输入、搜索词和已添加文章，仍可保存草稿', async () => {
  const save = open()
  await screen.findByDisplayValue('机器学习')
  fill('专栏名称', '检索入门')
  fill('查找已发布文章', '查询')
  click('添加 查询')
  vi.mocked(confirm).mockImplementationOnce(() => {})
  fireEvent.click(operation('发布专栏'))
  expect(confirm).toHaveBeenLastCalledWith(expect.any(String), expect.any(Function), { confirmText: '确认发布' })
  expect(save).not.toHaveBeenCalled()
  expect(screen.getByLabelText('专栏名称')).toHaveValue('检索入门')
  expect(screen.getByLabelText('查找已发布文章')).toHaveValue('查询')
  expect(screen.getByLabelText('移除 查询')).toBeEnabled()
  fireEvent.click(operation('保存草稿'))
  await screen.findByText('草稿已保存')
  expect(save).toHaveBeenCalledWith({
    version: 'v1', series: [{ ...group, title: '检索入门', article_ids: ['a', 'b'] }],
  })
})

it('取消下线和更新失败均保留编辑内容，重试成功后专栏仍公开', async () => {
  const published = { ...group, published: true }
  const save = open([published]).mockRejectedValueOnce({ status: 500 })
  await screen.findByDisplayValue('机器学习')
  fill('专栏名称', '机器学习入门')
  vi.mocked(confirm).mockImplementationOnce(() => {})
  fireEvent.click(operation('下线专栏'))
  expect(confirm).toHaveBeenLastCalledWith(expect.any(String), expect.any(Function), { confirmText: '下线' })
  expect(save).not.toHaveBeenCalled()
  fireEvent.click(operation('更新专栏'))
  expect(await screen.findByRole('alert')).toHaveTextContent('保存失败')
  expect(screen.getByLabelText('专栏名称')).toHaveValue('机器学习入门')
  expect(operation('更新专栏')).toBeEnabled()
  fireEvent.click(operation('更新专栏'))
  await screen.findByText('已更新公开专栏')
  expect(save).toHaveBeenLastCalledWith({ version: 'v1', series: [{ ...published, title: '机器学习入门' }] })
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
