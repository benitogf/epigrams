import { useEffect } from 'react'
import { MARGINS, pageDimensions } from './document'

const preferenceKey = 'epigrams-editor-view'

export function readEditorView() {
  try { return localStorage.getItem(preferenceKey) !== 'continuous' } catch { return true }
}

export function saveEditorView(showPages) {
  try { localStorage.setItem(preferenceKey, showPages ? 'pages' : 'continuous') } catch { /* The view still works when storage is unavailable. */ }
}

export function usePageGuides(hostRef, ready, enabled, layout) {
  useEffect(() => {
    if (!ready || !enabled) return
    const editor = hostRef.current.querySelector('.ql-editor')
    const container = editor.parentElement
    const guides = document.createElement('div')
    guides.className = 'page-guides'
    guides.setAttribute('aria-hidden', 'true')
    container.append(guides)
    let frame

    function updateGuides() {
      const style = getComputedStyle(editor)
      const topMargin = parseFloat(style.paddingTop)
      const leftMargin = parseFloat(style.paddingLeft)
      const rightMargin = parseFloat(style.paddingRight)
      const [paperWidth, paperHeight] = pageDimensions(layout)
      const margin = MARGINS[layout.margin]
      const contentWidth = editor.clientWidth - leftMargin - rightMargin
      const pageContentHeight = contentWidth * (paperHeight - 2 * margin) / (paperWidth - 2 * margin)
      if (pageContentHeight <= 0) return
      const contentHeight = Math.max(0, editor.lastElementChild.getBoundingClientRect().bottom - editor.getBoundingClientRect().top - topMargin)
      const count = Math.max(1, Math.ceil((contentHeight - 1) / pageContentHeight))
      guides.style.setProperty('--guide-inset', `${leftMargin}px`)
      guides.classList.toggle('compact-guides', rightMargin < 60)
      const fragment = document.createDocumentFragment()
      for (let page = 1; page < count; page++) {
        const boundary = document.createElement('div')
        boundary.className = 'page-boundary'
        boundary.style.top = `${topMargin + page * pageContentHeight}px`
        const label = document.createElement('span')
        label.textContent = `${page + 1}`
        boundary.append(label)
        fragment.append(boundary)
      }
      guides.replaceChildren(fragment)
    }

    function scheduleGuides() {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(updateGuides)
    }

    const resize = new ResizeObserver(scheduleGuides)
    resize.observe(editor)
    const changes = new MutationObserver(scheduleGuides)
    changes.observe(editor, { childList: true, subtree: true, characterData: true, attributes: true })
    editor.addEventListener('load', scheduleGuides, true)
    scheduleGuides()
    return () => {
      cancelAnimationFrame(frame)
      resize.disconnect()
      changes.disconnect()
      editor.removeEventListener('load', scheduleGuides, true)
      guides.remove()
    }
  }, [hostRef, ready, enabled, layout])
}
