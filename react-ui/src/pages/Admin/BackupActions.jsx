import { useEffect, useId, useState } from 'react'
import { CloudUpload, Download } from 'lucide-react'
import { backupApi } from '../../api/backup'
import { useModalDialog } from '../../hooks/useModalDialog'

function BackupConfirm({ remote, cancel, submit }) {
  const { dialogProps, dismiss, closeWith } = useModalDialog(cancel, 'button')
  const id = useId()
  return (
    <dialog {...dialogProps} className="motion-dialog ops-backup-confirm" aria-labelledby={id} aria-describedby={id + '-body'}>
      <h3 id={id}>{remote ? '备份到 GitHub？' : '下载到本机？'}</h3>
      <p id={id + '-body'}>{remote
        ? '将服务器上的博客内容同步到 GitHub，包含草稿等私有数据。请确认服务器配置的内容仓库为私有仓库。'
        : '将服务器上的博客内容打包为 ZIP 下载到本机。文件包含草稿等私有数据，请妥善保管。此操作不会同步到 GitHub。'}</p>
      <div className="ops-backup-buttons">
        <button type="button" onClick={dismiss}>取消</button>
        <button type="button" onClick={() => closeWith(submit)}>
          {remote ? '确认备份' : '确认下载'}
        </button>
      </div>
    </dialog>
  )
}

function failure(error, remote) {
  if (error.status === 401 || error.status === 403) return '登录已失效，请重新登录。'
  if (error.status === 409) return '服务器忙或内容校验未通过，请核对文章和资源后重新下载。'
  if (remote) return '未收到备份确认，请检查任务状态后再试。'
  return '下载失败，请检查网络及服务器可用空间后重新下载。'
}

function TaskStatus({ job }) {
  if (!job) return null
  if (!job.configured) return <p>服务器未启用手动同步，仍可下载到本机。</p>
  if (job.state === 'idle') return null
  const finished = Date.parse(job.finished_at)
  if (!Number.isFinite(finished)) return <p>{job.detail}</p>
  const date = new Date(finished).toLocaleString('zh-CN', {
    timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
  })
  return <p>上次手动备份 <time dateTime={job.finished_at}>{date}</time> · {job.detail}</p>
}

export default function BackupActions({ open, revision, onSettled }) {
  const [job, setJob] = useState(null)
  const [readFailed, setReadFailed] = useState(false)
  const [retry, setRetry] = useState(0)
  const [intent, setIntent] = useState('')
  const [sending, setSending] = useState('')
  const [notice, setNotice] = useState('')
  const [problem, setProblem] = useState('')
  const running = !!job?.configured && job.state === 'running'
  const syncing = sending === 'remote'
  const active = open || running
  const busy = running || !!sending
  const canSync = job?.configured && !readFailed

  // 只读轮询。收起时跟进已开始的任务，断网恢复后也不重发 POST。
  useEffect(() => {
    if (!active || syncing) return
    let valid = true
    let timer
    async function read() {
      try {
        const next = await backupApi.status()
        if (!valid) return
        setReadFailed(false)
        setJob(next)
        if (!next.configured || next.state !== 'running') {
          if (running) onSettled()
          return
        }
      } catch {
        if (!valid) return
        setReadFailed(true)
      }
      if (running) timer = setTimeout(read, 4000)
    }
    if (running) timer = setTimeout(read, 4000)
    else read()
    return () => { valid = false; clearTimeout(timer) }
  }, [active, running, syncing, revision, retry, onSettled])

  async function submit() {
    setIntent('')
    const remote = intent === 'remote'
    if (!intent || busy || (remote && !canSync)) return
    setSending(intent)
    setProblem('')
    setNotice('')
    try {
      if (remote) {
        const next = await backupApi.start()
        setJob(next)
        if (next.state !== 'running') onSettled()
      } else {
        const name = await backupApi.download()
        setNotice('已交给浏览器下载，请在下载记录中查看 ' + name)
      }
    } catch (error) {
      if (remote && error.status === 409) {
        setJob({ ...job, state: 'running', finished_at: null, detail: '已有备份任务或正在核验，请稍候。' })
      } else {
        setProblem(failure(error, remote))
      }
    } finally {
      setSending('')
    }
  }

  return <div className="ops-backup">
    <div className="ops-backup-buttons">
      <button type="button" disabled={busy || !canSync} onClick={() => setIntent('remote')}>
        <CloudUpload size={14} aria-hidden="true" />{running || syncing ? '备份中…' : '立即备份'}
      </button>
      <button type="button" disabled={busy} onClick={() => setIntent('download')}>
        <Download size={14} aria-hidden="true" />{sending === 'download' ? '下载中…' : '下载备份'}
      </button>
    </div>
    <div role="status">
      {readFailed ? <p>暂时无法读取备份状态。{running ? '稍后自动重试。' :
        <button type="button" className="ops-backup-retry" onClick={() => setRetry(n => n + 1)}>重试</button>}</p>
        : !syncing && <TaskStatus job={job} />}
      {notice && <p>{notice}</p>}
    </div>
    {problem && <p role="alert">{problem}</p>}
    {intent && <BackupConfirm remote={intent === 'remote'} cancel={() => setIntent('')} submit={submit} />}
  </div>
}
