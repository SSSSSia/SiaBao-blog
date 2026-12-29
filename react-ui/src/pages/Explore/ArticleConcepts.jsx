import { Link } from 'react-router-dom'
import { Orbit } from 'lucide-react'
import { conceptsFor, conceptPath } from './concepts'
import './ArticleConcepts.css'

export default function ArticleConcepts({ article }) {
  const concepts = conceptsFor(article)
  if (!concepts.length) return null
  return (
    <nav aria-label="文章相关概念" className="article-concepts">
      <span><Orbit size={16} aria-hidden="true" />知识图谱</span>
      {concepts.map(({ id, label }) => (
        <Link key={id} to={conceptPath(id)}>{label}</Link>
      ))}
    </nav>
  )
}
