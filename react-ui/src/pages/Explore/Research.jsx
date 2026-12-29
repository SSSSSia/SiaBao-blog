import { ArrowUpRight, BookOpen } from 'lucide-react'
import { Link } from 'react-router-dom'

const papers = [
  { name: 'GraphRAG', id: '2404.16130', approach: '构建实体图，按社区生成摘要', question: '整个语料库有哪些共同主题？' },
  { name: 'HippoRAG', id: '2405.14831', approach: '用个性化 PageRank 关联知识图谱中的概念', question: '哪些分散的事实能串成答案？' },
  { name: 'LightRAG', id: '2410.05779', approach: '结合实体细节与高层主题的双层检索', question: '具体实体与宏观主题有什么联系？' },
  { name: 'RAPTOR', id: '2401.18059', approach: '递归聚类和摘要，建立多层文本树', question: '如何从长文全貌追溯到段落细节？' },
  { name: 'Think-on-Graph', id: '2307.07697', approach: '让模型沿已有知识图谱逐步搜索关系', question: '哪些实体和关系构成推理路径？' },
]

function PaperLink({ paper }) {
  return (
    <a className="research-paper" href={'https://arxiv.org/abs/' + paper.id}
      target="_blank" rel="noopener noreferrer" aria-label={paper.name + ' 论文'}>
      {paper.name}<ArrowUpRight size={14} aria-hidden="true" />
    </a>
  )
}

export function RelatedPapers({ node }) {
  const subjects = [node.label, ...(node.blog?.articles || []).map(a => a.title)]
  const matches = papers.filter(paper => subjects.some(subject =>
    /^RAG$/i.test(subject) || subject?.toLowerCase().includes(paper.name.toLowerCase())))
  if (!matches.length) return null
  return (
    <section className="constellation-panel-section">
      <h4 className="constellation-panel-section-title"><BookOpen size={14} /> 相关论文</h4>
      <div className="research-papers">
        {matches.map(paper => <PaperLink key={paper.id} paper={paper} />)}
        <Link to="/explore?view=routes#research">技术对照</Link>
      </div>
    </section>
  )
}

export function ResearchComparison() {
  return (
    <section id="research" className="research-comparison" aria-labelledby="research-heading">
      <h2 id="research-heading">技术对照</h2>
      <p>五种检索与推理方法，点击名称查看原始论文。</p>
      <table>
        <thead><tr><th scope="col">方法</th><th scope="col">核心思路</th><th scope="col">关注的问题</th></tr></thead>
        <tbody>
          {papers.map(paper => (
            <tr key={paper.id}>
              <th scope="row"><PaperLink paper={paper} /></th>
              <td>{paper.approach}</td>
              <td>{paper.question}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  )
}
