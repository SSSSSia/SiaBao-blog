import { useEffect, useMemo, useState } from 'react'

// 离开小屏布局时清除临时开合状态，避免隐藏桌面控件或保留手机端的键盘监听。
export function useMobilePanel(maxWidth) {
  const query = useMemo(() => window.matchMedia?.(`(max-width: ${maxWidth}px)`), [maxWidth])
  const [mobile, setMobile] = useState(!!query?.matches)
  const [active, setActive] = useState(false)

  useEffect(() => {
    function update() {
      setMobile(query.matches)
      if (!query.matches) setActive(false)
    }
    query?.addEventListener?.('change', update)
    return () => query?.removeEventListener?.('change', update)
  }, [query])

  return [active, setActive, mobile]
}
