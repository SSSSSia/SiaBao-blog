import ArticleList from '../ArticleList'

// 保留历史 /search?q=… 链接和浏览器导航记录。
export default function Search() {
  return <ArticleList searchPage />
}
