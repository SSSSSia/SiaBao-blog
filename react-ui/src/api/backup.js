import { ApiError, get, post } from '../utils/request'
import { localStorage } from '../utils/storage'

const endpoint = '/api/operations/backup'
const options = { cache: 'no-store', redirect: 'error' }

function checked(data) {
  if (typeof data?.configured !== 'boolean' ||
      !['idle', 'running', 'verified', 'pending', 'failed'].includes(data.state)) {
    throw new Error('无法读取备份状态')
  }
  return data
}

// 通用下载器只支持 GET。备份需在确认后 POST，超时覆盖整个 ZIP 的接收过程。
async function download() {
  const token = localStorage.get('token')
  if (!token) throw new ApiError('请重新登录', '401', null, 401)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 180000)
  try {
    const response = await fetch(endpoint + '/download', {
      ...options,
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify({ confirm: true }),
      signal: controller.signal,
    })
    if (!response.ok) throw new ApiError('备份下载失败', String(response.status), null, response.status)
    if (!/^application\/zip(?:;|$)/i.test(response.headers.get('Content-Type'))) {
      throw new Error('无效的备份格式')
    }
    const blob = await response.blob()
    if (!blob.size) throw new Error('备份文件为空')
    const disposition = response.headers.get('Content-Disposition') || ''
    const name = disposition.match(/\bsiabao-content-\d{8}-\d{6}\.zip\b/i)?.[0] || 'siabao-content.zip'
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    try {
      link.href = url
      link.download = name
      document.body.appendChild(link)
      link.click()
    } finally {
      link.remove()
      // 为异步接管下载的浏览器保留短暂的读取时间。
      setTimeout(() => URL.revokeObjectURL(url), 30000)
    }
    return name
  } finally {
    clearTimeout(timer)
  }
}

export const backupApi = {
  status: () => get(endpoint, {}, options).then(checked),
  start: () => post(endpoint, { confirm: true }, options).then(checked),
  download,
}
