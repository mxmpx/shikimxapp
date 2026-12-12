import React, { useEffect, useState } from 'react'

interface TopProgressBarProps {
  /** Changing this key triggers a smooth YouTube/GitHub-style top progress sweep. */
  triggerKey: string
}

export const TopProgressBar: React.FC<TopProgressBarProps> = ({
  triggerKey,
}) => {
  const [width, setWidth] = useState(0)
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    setVisible(true)
    setWidth(18)
    const t1 = window.setTimeout(() => setWidth(72), 60)
    const t2 = window.setTimeout(() => setWidth(100), 260)
    const t3 = window.setTimeout(() => {
      setVisible(false)
      setWidth(0)
    }, 500)
    return () => {
      window.clearTimeout(t1)
      window.clearTimeout(t2)
      window.clearTimeout(t3)
    }
  }, [triggerKey])

  if (!visible) return null

  return (
    <div className="mx-top-progress" aria-hidden="true">
      <div
        className="mx-top-progress-bar"
        style={{ width: `${width}%`, opacity: width >= 100 ? 0 : 1 }}
      />
    </div>
  )
}
