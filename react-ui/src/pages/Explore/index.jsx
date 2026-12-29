import { Link, useSearchParams } from 'react-router-dom'
import { Orbit, Route, TrendingUp } from 'lucide-react'
import Header from '../../components/layout/Header'
import Footer from '../../components/layout/Footer'
import Constellation from './Constellation'
import ReadingRoutes from './ReadingRoutes'
import { resolveView } from './exploreData'
import './Explore.css'

const views = [
  { key: 'mine', icon: <Orbit size={17} aria-hidden="true" />, title: '我的知识图谱', to: '/explore' },
  { key: 'trends', icon: <TrendingUp size={17} aria-hidden="true" />, title: '技术趋势', to: '/explore?view=trends' },
  { key: 'routes', icon: <Route size={17} aria-hidden="true" />, title: '阅读路线', to: '/explore?view=routes' },
]

export default function Explore() {
  const [params] = useSearchParams()
  const view = resolveView(params)
  return (
    <div className="page">
      <Header />
      <main className="main explore-main">
        <div className="container">
          <div className="explore-heading">
            <h1>探索</h1>
            <nav aria-label="探索视图">
              {views.map(({ key, icon, title, to }) => (
                <Link key={key} to={to} aria-current={view === key ? 'page' : undefined}>
                  {icon}{title}
                </Link>
              ))}
            </nav>
          </div>
          {view === 'routes' ? <ReadingRoutes /> : <Constellation key={view} view={view} />}
        </div>
      </main>
      <Footer />
    </div>
  )
}
