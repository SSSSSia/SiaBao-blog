import { useLayoutEffect } from 'react'

// 直达链接沿用静态页的完整预览。站内跳转由 React 管理元数据，卸载时一并清除。
export default function ArticleMetadata({ article, publicPath }) {
  const url = new URL(publicPath, window.location.origin).href
  const summary = article.excerpt?.trim().slice(0, 200) || article.title
  useLayoutEffect(() => {
    document.title = article.title + " · SiaBao's Blog"
  }, [article.title])

  if (document.head.querySelector('link[rel="canonical"][data-public]')) return null
  if (article.status !== 'published') return <meta name="robots" content="noindex" />
  return (
    <>
      <link rel="canonical" href={url} />
      <meta name="description" content={summary} />
      <meta property="og:title" content={article.title} />
      <meta property="og:description" content={summary} />
      <meta property="og:type" content="article" />
      <meta property="og:url" content={url} />
      <meta property="og:image" content={window.location.origin + '/social-preview.png'} />
    </>
  )
}
