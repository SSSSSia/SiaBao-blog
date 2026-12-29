import { seriesApi } from './series'

afterEach(() => vi.unstubAllGlobals())

it('专栏公开、文章引用和管理读写走独立接口，保留版本号', async () => {
  const config = { version: 'v1', series: [] }
  const request = vi.fn(async path => Response.json({
    code: '200',
    data: path.endsWith('/admin') ? config : path.includes('/links/') ? { incoming: [], outgoing: [] } : [],
  }))
  vi.stubGlobal('fetch', request)
  expect(await seriesApi.list()).toEqual([])
  expect(await seriesApi.links('a b')).toEqual({ incoming: [], outgoing: [] })
  expect(await seriesApi.getAdmin()).toEqual(config)
  expect(await seriesApi.saveAdmin(config)).toEqual(config)
  expect(request.mock.calls.map(([path]) => path)).toEqual([
    '/api/series', '/api/series/links/a%20b', '/api/series/admin', '/api/series/admin',
  ])
  expect(request.mock.calls[3][1]).toMatchObject({ method: 'PUT', body: JSON.stringify(config) })
})
