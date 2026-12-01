import { useEffect, useRef } from 'react'

export default function Dialog({ title, children, onClose, className = '', dismissible = true }) {
  const ref = useRef(null)
  useEffect(() => {
    const dialog = ref.current
    const previousFocus = document.activeElement
    dialog.showModal()
    return () => {
      dialog.close()
      queueMicrotask(() => {
        if (document.querySelector('dialog[open]')) return
        const target = previousFocus?.isConnected ? previousFocus : document.querySelector('.menu-toggle')
        target?.focus()
      })
    }
  }, [])
  return <dialog ref={ref} className={`app-dialog ${className}`} aria-label={title}
    onCancel={event => { event.preventDefault(); if (dismissible) onClose() }} onClick={event => { if (dismissible && event.target === ref.current) onClose() }}>
    <div className="dialog-body">
      <div className="dialog-heading"><h2>{title}</h2><button className="icon-button" aria-label={`Close ${title.toLowerCase()}`} disabled={!dismissible} onClick={onClose}>×</button></div>
      {children}
    </div>
  </dialog>
}
