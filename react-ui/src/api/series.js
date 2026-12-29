import { refreshAfter } from '../queries/publicClient'
import { get, put } from '../utils/request'

const base = '/api/series'

export const seriesApi = {
  list: () => get(base),
  links: id => get(base + '/links/' + encodeURIComponent(id)),
  getAdmin: () => get(base + '/admin'),
  saveAdmin: data => refreshAfter(put(base + '/admin', data)),
}
