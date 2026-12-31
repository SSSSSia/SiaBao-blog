import { useCallback, useEffect, useId, useState } from 'react'
import { CheckCircle2, ChevronDown, CircleAlert, CircleHelp, RotateCw, TriangleAlert } from 'lucide-react'
import { statisticsApi } from '../../api/statistics'
import BackupActions from './BackupActions'
import './OperationsPanel.css'

const labels = {
  https: '首页 HTTPS', script: '入口脚本', articles: '公开列表', article: '文章正文',
  certificate: '证书有效期', disk: '磁盘空间', backup: '内容备份',
}
const states = {
  ok: ['正常', CheckCircle2], warning: ['提醒', TriangleAlert],
  error: ['异常', CircleAlert], unknown: ['待核验', CircleHelp],
}
const time = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
})
const name = key => labels[key] || '未知项目'

function StatusIcon({ state }) {
  const [label, Icon] = states[state] || states.unknown
  return <Icon className={'ops-icon ops-' + state} aria-label={label} size={17} />
}

export default function OperationsPanel() {
  const id = useId()
  const [open, setOpen] = useState(false)
  const [revision, update] = useState(0)
  const recheck = useCallback(() => update(n => n + 1), [])
  const [result, setResult] = useState(null)
  const busy = result?.revision !== revision
  const report = result?.report
  useEffect(() => {
    let active = true
    statisticsApi.getOperations(revision > 0).then(report => {
      if (!Array.isArray(report?.checks) || !report.checks.length || !Number.isFinite(Date.parse(report.checked_at))) {
        throw new Error('invalid')
      }
      if (active) setResult({ revision, report })
    }).catch(() => { if (active) setResult({ revision, report: null }) })
    return () => { active = false }
  }, [revision])

  const issues = report?.checks.filter(row => row.state !== 'ok') || []
  const state = issues.some(row => row.state === 'error') ? 'error' : issues.length ? 'warning' : 'ok'
  const recovered = report?.recovered || []
  return <section className="ops" aria-label="站点运行状态" aria-busy={busy}>
    <div className="ops-heading">
      {report ? <button type="button" className="ops-expand" aria-expanded={open}
        aria-controls={id} onClick={() => setOpen(!open)}>
        <StatusIcon state={state} />
        <span>
          <strong>{issues.length ? issues.length + ' 项需关注' : '站点运行正常'}</strong>
          {issues.length > 0 && <span className="ops-issues">{issues.map(row => name(row.key)).join('、')}</span>}
          {recovered.length > 0 && <span className="ops-issues">已恢复 · {recovered.map(name).join('、')}</span>}
        </span>
        <ChevronDown size={16} className="ops-arrow" />
      </button> : busy ? <span role="status">正在检查站点运行状态…</span>
        : <span role="alert">暂时无法获取运行状态</span>}
      {report && <time dateTime={report.checked_at}>{time.format(new Date(report.checked_at))} 检查</time>}
      <button type="button" className="ops-recheck" disabled={busy} onClick={recheck}>
        <RotateCw size={14} aria-hidden="true" />{busy ? '检查中' : '重新检查'}
      </button>
    </div>
    {/* 折叠时保留备份任务的轮询，同时让内部控件立即退出键盘导航。 */}
    {report && <div id={id} className="ops-fold" inert={!open} aria-hidden={!open}>
      <div className="ops-details">
        <ul className="ops-list">
          {report.checks.map(row => <li key={row.key}>
            <StatusIcon state={row.state} />
            <div>
              <strong>{name(row.key)}</strong>
              <p>{row.detail}</p>
              {row.key === 'backup' && <BackupActions open={open} revision={revision} onSettled={recheck} />}
            </div>
          </li>)}
        </ul>
        <p className="ops-note">服务器每 15 分钟检查一次，时间为北京时间。备份状态来自最近一次任务或发布核验，重新检查只读取回执。</p>
      </div>
    </div>}
  </section>
}
