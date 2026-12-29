import { ArrowUpRight, Github } from 'lucide-react'
import Header from '../components/layout/Header'
import Footer from '../components/layout/Footer'
import './Projects.css'

const profile = 'https://github.com/SSSSSia'

const projects = [
  {
    name: 'CadAgent',
    category: '三维建模',
    description: '在 FreeCAD 中用自然语言描述零件，创建三维模型，也可以继续对话修改已有模型。',
    tags: ['FreeCAD 插件', 'CadQuery', 'ReAct'],
    drawing: (
      <>
        <path d="M18 30 50 14 82 30 50 46Z" className="project-accent" />
        <path d="M18 30v34l32 16 32-16V30M50 46v34" />
        <path d="M18 64 50 48 82 64M50 48V14" strokeDasharray="3 4" opacity=".5" />
        <ellipse cx="50" cy="30" rx="12" ry="6" className="project-paper" />
        <path d="M12 72 44 88M12 77V67M44 83v10M89 30v34M85 30h8M85 64h8" opacity=".6" />
      </>
    ),
  },
  {
    name: 'PDF-Bilingual-Reader',
    category: '双语阅读',
    description: '在桌面端左右对照 PDF 原文和译文。支持 OCR，尽量保留原文的公式与排版。',
    tags: ['PDF', 'OCR', '本地优先'],
    drawing: (
      <>
        <rect x="10" y="18" width="37" height="59" rx="3" className="project-paper" />
        <rect x="53" y="23" width="37" height="59" rx="3" className="project-accent" />
        <path d="M21 44 28 28 35 44M23 39h10M18 53h21M18 60h21M18 67h12" />
        <path d="M71 32v4M62 36h19M66 36q3 11 14 14M77 36q-5 11-15 14M61 58h21M61 65h21M61 72h13" />
      </>
    ),
  },
  {
    name: 'YesBoss',
    category: '多智能体协作',
    description: '通过飞书机器人分配任务，智能体负责规划步骤、并行执行，并在需要时交由人工审批。',
    tags: ['Java', '飞书机器人', '人工审批'],
    drawing: (
      <>
        <path d="M50 21v10H17v13M50 31h33v13M50 31v13M17 56v13h66V56M50 56v19" />
        <rect x="39" y="7" width="22" height="16" rx="4" className="project-accent" />
        {[17, 50, 83].map(x => (
          <circle key={x} cx={x} cy="50" r="9" className="project-paper" />
        ))}
        <circle cx="50" cy="83" r="11" className="project-accent" />
        <path d="m45 83 4 4 6-8" />
      </>
    ),
  },
  {
    name: 'SiaBao-blog',
    category: '个人博客',
    description: '你正在阅读的博客。用 Markdown 记录研究与实践，通过知识图谱串联文章、概念与论文。',
    tags: ['React', 'FastAPI', 'Markdown'],
    drawing: (
      <>
        <rect x="10" y="17" width="80" height="63" rx="5" className="project-paper" />
        <path d="M10 31h80M18 24h1M25 24h1M32 24h1M19 43h23M19 51h16M19 59h20M19 67h13" />
        <path d="M54 64 66 47 81 57 54 64 73 73 81 57" opacity=".6" />
        <g className="project-accent">
          <circle cx="66" cy="47" r="6" /><circle cx="54" cy="64" r="4" />
          <circle cx="81" cy="57" r="4" /><circle cx="73" cy="73" r="3" />
        </g>
      </>
    ),
  },
]

export default function Projects() {
  return (
    <div className="page">
      <Header />
      <main className="main projects">
        <div className="container">
          <div className="projects-heading">
            <h1>项目</h1>
            <a href={profile} target="_blank" rel="noopener noreferrer">
              <Github size={17} aria-hidden="true" />SSSSSia<ArrowUpRight size={15} aria-hidden="true" />
            </a>
          </div>
          <div className="projects-grid">
            {projects.map(({ name, category, description, tags, drawing }) => (
              <article key={name} className="projects-work">
                <a href={profile + '/' + name} target="_blank" rel="noopener noreferrer"
                  aria-label={'在 GitHub 查看 ' + name + ' 源码'}>
                  <svg className="projects-drawing" viewBox="0 0 100 100" aria-hidden="true"
                    stroke="currentColor" fill="none" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                    {drawing}
                  </svg>
                  <div className="projects-caption">
                    {category}
                    <ArrowUpRight size={19} aria-hidden="true" />
                  </div>
                  <h2>{name}</h2>
                  <p>{description}</p>
                  <ul>{tags.map(tag => <li key={tag}>{tag}</li>)}</ul>
                </a>
              </article>
            ))}
          </div>
        </div>
      </main>
      <Footer />
    </div>
  )
}
