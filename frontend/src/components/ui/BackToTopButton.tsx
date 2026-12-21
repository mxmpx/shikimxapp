import React, { useEffect, useRef, useState } from 'react'

export const BackToTopButton: React.FC = () => {
  const [visible, setVisible] = useState(false)
  const activeScrollerRef = useRef<HTMLElement | null>(null)

  useEffect(() => {
    let ticking = false
    const handleScroll = (e: Event) => {
      const target = e.target
      if (ticking) return
      ticking = true
      window.requestAnimationFrame(() => {
        if (
          window.innerWidth <= 900 &&
          document.querySelector('.modal-shell')
        ) {
          setVisible(false)
          ticking = false
          return
        }
        if (
          target instanceof HTMLElement &&
          target.scrollHeight > target.clientHeight
        ) {
          activeScrollerRef.current = target
          setVisible(target.scrollTop > 360)
        } else {
          activeScrollerRef.current = null
          setVisible(window.scrollY > 360)
        }
        ticking = false
      })
    }

    document.addEventListener('scroll', handleScroll, {
      capture: true,
      passive: true,
    })
    window.addEventListener('scroll', handleScroll, { passive: true })
    setVisible(window.scrollY > 360)
    return () => {
      document.removeEventListener('scroll', handleScroll, true)
      window.removeEventListener('scroll', handleScroll)
    }
  }, [])

  if (!visible) return null

  return (
    <button
      type="button"
      className="mx-back-to-top"
      onClick={() => {
        const scroller = activeScrollerRef.current
        if (
          scroller &&
          document.body.contains(scroller) &&
          scroller.scrollTop > 0
        ) {
          scroller.scrollTo({ top: 0, behavior: 'smooth' })
        } else {
          window.scrollTo({ top: 0, behavior: 'smooth' })
        }
      }}
      aria-label="Наверх"
      title="Наверх"
    >
      <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor">
        <path d="M12 5l-7 7 1.41 1.41L11 8.83V19h2V8.83l4.59 4.58L19 12l-7-7z" />
      </svg>
    </button>
  )
}
