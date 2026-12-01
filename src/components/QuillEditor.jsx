import { useRef, useEffect, useState } from 'react'
import Quill from 'quill'
import Dialog from './Dialog'
import DocumentLibrary from './DocumentLibrary'
import Icon from './Icon'
import 'quill/dist/quill.snow.css'
import { createBackup, DEFAULT_LAYOUT, MARGINS, pageDimensions, parseBackup, validateDocument } from '../lib/document'
import { DEFAULT_DOCUMENT_ID, initializeDocuments, createDocument, getDocument, listDocuments, renameDocument, exportStoredData, listRecoveryVersions, saveDocument } from '../lib/documentStore'
import { readEditorView, saveEditorView, usePageGuides } from '../lib/pageGuides'

const imageMimetypes = ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/svg+xml', 'image/bmp', 'image/apng', 'image/vnd.microsoft.icon']

function stripColors(node, delta) {
  delta.ops.forEach(op => {
    if (op.attributes) {
      delete op.attributes.color
      delete op.attributes.background
    }
  })
  return delta
}

function downloadJSON(value, name) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function readImage(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result)
    reader.onerror = () => reject(new Error('The image could not be read. Please try again.'))
    reader.onabort = () => reject(new Error('Image loading was cancelled.'))
    reader.readAsDataURL(file)
  })
}

export default function QuillEditor() {
  const hostRef = useRef(null)
  const editorRef = useRef(null)
  const fileRef = useRef(null)
  const activeRef = useRef({ id: DEFAULT_DOCUMENT_ID, revision: null })
  const initializedRef = useRef(false)
  const layoutRef = useRef(DEFAULT_LAYOUT)
  const readyRef = useRef(false)
  const dirtyRef = useRef(false)
  const generationRef = useRef(0)
  const timerRef = useRef(null)
  const saveQueueRef = useRef(Promise.resolve())
  const mountedRef = useRef(false)
  const replacingRef = useRef(false)
  const [ready, setReady] = useState(false)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('Loading…')
  const [error, setError] = useState('')
  const [layout, setLayout] = useState(DEFAULT_LAYOUT)
  const [versions, setVersions] = useState(null)
  const [panel, setPanel] = useState(null)
  const [documents, setDocuments] = useState([])
  const [currentDocument, setCurrentDocument] = useState({ id: DEFAULT_DOCUMENT_ID, name: 'default' })
  const [showPages, setShowPages] = useState(readEditorView)
  const [width, height] = pageDimensions(layout)
  usePageGuides(hostRef, ready, showPages, layout)

  function changeEditorView(pages) {
    setShowPages(pages)
    saveEditorView(pages)
  }

  function readEditorDocument() {
    return validateDocument({ delta: editorRef.current.getContents(), layout: layoutRef.current })
  }

  function showError(error) {
    if (!mountedRef.current) return
    setError(error.message || 'The operation failed. Export your document to keep a copy.')
    setStatus('Not saved')
  }

  function queueSave(document, generation = generationRef.current) {
    const session = activeRef.current
    const save = saveQueueRef.current.then(async () => {
      if (mountedRef.current) setStatus('Saving…')
      const record = await saveDocument(session.id, document, session.revision)
      session.revision = record.revision
      if (activeRef.current === session && generation === generationRef.current) dirtyRef.current = false
      if (mountedRef.current && activeRef.current === session) {
        setCurrentDocument({ id: record.documentId, name: record.name })
        setStatus(dirtyRef.current ? 'Unsaved changes' : 'Saved')
        setError('')
      }
      return record
    })
    saveQueueRef.current = save.catch(() => {})
    return save
  }

  function scheduleSave() {
    if (!readyRef.current) return
    generationRef.current++
    dirtyRef.current = true
    setStatus('Unsaved changes')
    clearTimeout(timerRef.current)
    timerRef.current = setTimeout(() => {
      try { queueSave(readEditorDocument()).catch(showError) } catch (error) { showError(error) }
    }, 700)
  }

  async function flushSave() {
    clearTimeout(timerRef.current)
    try {
      if (readyRef.current && dirtyRef.current) await queueSave(readEditorDocument())
      else await saveQueueRef.current
    } catch (error) { showError(error); throw error }
  }

  function displayDocument(document) {
    editorRef.current.setContents(document.delta, 'silent')
    editorRef.current.history.clear()
    layoutRef.current = document.layout
    setLayout(document.layout)
    readyRef.current = true
    setReady(true)
    editorRef.current.enable()
  }

  function activateDocument(record) {
    activeRef.current = { id: record.documentId, revision: record.revision }
    generationRef.current++
    dirtyRef.current = false
    readyRef.current = false
    setReady(false)
    setCurrentDocument({ id: record.documentId, name: record.name })
    setVersions(null)
    setError('')
    editorRef.current.disable()
    editorRef.current.setText('', 'silent')
    editorRef.current.history.clear()
    layoutRef.current = DEFAULT_LAYOUT
    setLayout(DEFAULT_LAYOUT)
    try { sessionStorage.setItem('epigrams-active-document', record.documentId) } catch { /* Selection still works without browser preferences. */ }
    displayDocument(validateDocument(record.document))
    setStatus('Saved')
  }

  useEffect(() => {
    mountedRef.current = true
    let cancelled = false
    const host = hostRef.current
    const element = document.createElement('div')
    host.append(element)
    const editor = new Quill(element, {
      readOnly: true, theme: 'snow',
      modules: {
        uploader: { mimetypes: imageMimetypes, handler: uploadImages },
        clipboard: { matchers: [[Node.ELEMENT_NODE, stripColors]] },
        toolbar: [[{ list: 'ordered' }, { list: 'bullet' }, { align: [false, 'center', 'right', 'justify'] }],
          ['bold', 'italic', 'underline'], [{ color: [] }, { background: [] }, 'clean'], ['image']],
      },
    })
    editorRef.current = editor
    editor.root.setAttribute('aria-label', 'Document')
    editor.on('text-change', scheduleSave)

    async function loadDocument() {
      try {
        await initializeDocuments()
        if (cancelled) return
        initializedRef.current = true
        const available = await listDocuments()
        let selected = DEFAULT_DOCUMENT_ID
        try { selected = sessionStorage.getItem('epigrams-active-document') || selected } catch { /* Use default when browser preferences are unavailable. */ }
        const id = available.some(document => document.id === selected) ? selected : available[0]?.id
        const record = await getDocument(id)
        if (cancelled) return
        setDocuments(available)
        activateDocument(record)
      } catch (error) {
        if (!cancelled) showError(error)
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    loadDocument()
    const warnBeforeLeaving = event => {
      if (!dirtyRef.current && !replacingRef.current) return
      event.preventDefault()
      event.returnValue = ''
    }
    const saveWhenHidden = () => {
      if (document.visibilityState === 'hidden' && !replacingRef.current) flushSave().catch(showError)
    }
    window.addEventListener('beforeunload', warnBeforeLeaving)
    document.addEventListener('visibilitychange', saveWhenHidden)
    return () => {
      cancelled = true
      mountedRef.current = false
      readyRef.current = false
      clearTimeout(timerRef.current)
      editor.off('text-change', scheduleSave)
      window.removeEventListener('beforeunload', warnBeforeLeaving)
      document.removeEventListener('visibilitychange', saveWhenHidden)
      host.replaceChildren()
    }
    // The editor's handlers use refs so pending saves always see the current document.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function changeLayout(name, value) {
    const next = { ...layoutRef.current, [name]: value }
    layoutRef.current = next
    setLayout(next)
    scheduleSave()
  }

  async function withEditorLocked(action) {
    if (replacingRef.current) return
    replacingRef.current = true
    setBusy(true)
    editorRef.current.disable()
    try { return await action() } finally {
      replacingRef.current = false
      if (readyRef.current) editorRef.current.enable()
      setBusy(false)
    }
  }

  async function uploadImages(range, files) {
    if (!readyRef.current || replacingRef.current) return
    const session = activeRef.current
    try { await withEditorLocked(async () => {
      const images = await Promise.all(files.map(readImage))
      if (!mountedRef.current || activeRef.current !== session) return
      const Delta = Quill.import('delta')
      const update = images.reduce((delta, image) => delta.insert({ image }), new Delta().retain(range.index).delete(range.length))
      editorRef.current.updateContents(update, 'api')
      editorRef.current.setSelection(range.index + images.length, 0, 'silent')
    }) } catch (error) { showError(error) }
  }

  async function showDocuments() {
    try { setDocuments(await listDocuments()); setPanel('documents') } catch (error) { showError(error) }
  }

  async function openDocument(prepareRecord) {
    await withEditorLocked(async () => {
      await flushSave()
      const record = await prepareRecord()
      setDocuments(await listDocuments())
      setPanel(null)
      try { activateDocument(record) } catch (error) { showError(error) }
      window.scrollTo(0, 0)
    })
  }

  async function changeDocumentName(id, name) {
    await withEditorLocked(async () => {
      await flushSave()
      const record = await renameDocument(id, name)
      if (activeRef.current.id === id) setCurrentDocument({ id, name: record.name })
      setDocuments(await listDocuments())
    })
  }

  async function replaceDocument(prepareDocument) {
    if (replacingRef.current) return
    try { await withEditorLocked(async () => {
      const document = await prepareDocument()
      if (!document) return
      if (!initializedRef.current) {
        await initializeDocuments(undefined, async () => document)
        initializedRef.current = true
        const record = await getDocument(DEFAULT_DOCUMENT_ID)
        activeRef.current = { id: record.documentId, revision: record.revision }
        setCurrentDocument({ id: record.documentId, name: record.name })
      }
      await flushSave()
      const generation = ++generationRef.current
      await queueSave(document, generation)
      displayDocument(document)
      setVersions(null)
    }) } catch (error) { showError(error) }
  }

  async function importFile(event) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    await replaceDocument(async () => {
      if (file.size > 50 * 1024 * 1024) throw new Error('Choose a backup smaller than 50 MB.')
      const document = parseBackup(await file.text())
      if (!window.confirm(`Replace “${currentDocument.name}” with the backup? Its current saved version will remain in Recovery.`)) return
      return document
    })
  }

  function exportDocument() {
    const name = currentDocument.name.replace(/[^\p{L}\p{N}_-]+/gu, '-').slice(0, 80)
    try { downloadJSON(createBackup(readEditorDocument()), `epigrams-${name}-${new Date().toISOString().slice(0, 10)}.json`) } catch (error) { showError(error) }
  }

  async function showRecovery() {
    const session = activeRef.current
    try {
      const entries = await listRecoveryVersions(session.id)
      if (activeRef.current === session) setVersions({ documentId: session.id, entries })
    } catch (error) { showError(error) }
  }

  async function exportRecoveryData() {
    try {
      downloadJSON(await exportStoredData(activeRef.current.id), 'epigrams-recovery-data.json')
    } catch (error) { showError(error) }
  }

  async function printDocument() {
    try { await withEditorLocked(async () => {
      await flushSave()
      await Promise.all(Array.from(editorRef.current.root.querySelectorAll('img'), image => image.decode().catch(() => {})))
      window.print()
    }) } catch (error) { showError(error) }
  }

  return <div className="document-app" style={{ '--page-width': `${width}mm`, '--page-height': `${height}mm`, '--page-margin': `${MARGINS[layout.margin]}mm` }}>
    <style>{`@page { size: ${width}mm ${height}mm; margin: ${MARGINS[layout.margin]}mm; background: #1a1a1a; }`}</style>
    <header className="document-controls">
      <div className="document-actions">
        <button className="icon-button menu-toggle" aria-label="Open document menu" aria-haspopup="dialog" onClick={() => setPanel('menu')}>
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16" /></svg>
        </button>
        <strong className="wordmark">epigrams<span>.</span></strong>
        <button className="document-switcher" aria-label="Open documents" title={currentDocument.name} aria-haspopup="dialog" disabled={loading || busy || !initializedRef.current} onClick={showDocuments}><Icon name="page" /><span>{currentDocument.name}</span><span aria-hidden="true">⌄</span></button>
        <span className={`save-status ${status === 'Saved' ? 'is-saved' : ''}`} role="status">{status}</span>
        <button className="layout-shortcut" onClick={() => setPanel('settings')} disabled={!ready || busy} aria-label="Page setup" aria-haspopup="dialog">
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><rect x="5" y="3" width="14" height="18" rx="2"/><path d="M9 8h6M9 12h6M9 16h4"/></svg>
          <span>{layout.paper.toUpperCase()} <span className="layout-orientation">· {layout.orientation}</span></span>
        </button>
      </div>
      {error && <div role="alert" className="error-message">{error} <button onClick={exportRecoveryData}>Export recovery data</button></div>}
    </header>
    {panel === 'menu' && <Dialog title="Document" className="document-menu" onClose={() => setPanel(null)}>
      <p className="dialog-description">{currentDocument.name} · Saved on this device.</p>
      <div className="menu-actions">
        <button aria-label="Documents" disabled={loading || busy || !initializedRef.current} onClick={showDocuments}><Icon name="library" /><span>Documents</span><small>Create, rename or switch documents</small></button>
        <button aria-label="Export backup" disabled={!ready || busy} onClick={() => { setPanel(null); exportDocument() }}><Icon name="download" /><span>Export backup</span><small>Save a portable copy of your document</small></button>
        <button aria-label="Import backup" disabled={busy || loading} onClick={() => { setPanel(null); fileRef.current.click() }}><Icon name="upload" /><span>Import backup</span><small>Open a previously exported document</small></button>
        <button aria-label="Recovery" disabled={busy || loading} onClick={() => { setPanel(null); showRecovery() }}><Icon name="history" /><span>Recovery</span><small>Browse and restore earlier saves</small></button>
        <div className="menu-divider" />
        <button aria-label="Page setup" disabled={!ready || busy} onClick={() => setPanel('settings')}><Icon name="page" /><span>Page setup</span><small>Paper, margins and editor view</small></button>
        <button aria-label="Print / PDF" disabled={!ready || busy} onClick={() => { setPanel(null); printDocument() }}><Icon name="print" /><span>Print / PDF</span><small>Print with your document’s layout</small></button>
      </div>
    </Dialog>}
    {panel === 'documents' && <DocumentLibrary documents={documents} currentId={currentDocument.id} busy={busy} onClose={() => setPanel(null)} onOpen={id => openDocument(() => getDocument(id))} onCreate={name => openDocument(() => createDocument(name))} onRename={changeDocumentName} />}
    {panel === 'settings' && <Dialog title="Page setup" onClose={() => setPanel(null)}>
      <p className="dialog-description">Shape the page around your writing.</p>
      <div className="layout-settings">
        <div className="paper-preview" aria-hidden="true"><div className="preview-sheet" style={{ aspectRatio: `${width} / ${height}`, padding: `${MARGINS[layout.margin] / width * 100}%` }}><i/><i/><i/><i/><i/></div><span>{width} × {height} mm</span></div>
        <div className="page-controls">
          <label>Paper<select aria-label="Paper" value={layout.paper} disabled={!ready || busy} onChange={event => changeLayout('paper', event.target.value)}><option value="a4">A4</option><option value="letter">Letter</option><option value="legal">Legal</option></select></label>
          <label>Orientation<select aria-label="Orientation" value={layout.orientation} disabled={!ready || busy} onChange={event => changeLayout('orientation', event.target.value)}><option value="portrait">Portrait</option><option value="landscape">Landscape</option></select></label>
          <label>Margins<select aria-label="Margins" value={layout.margin} disabled={!ready || busy} onChange={event => changeLayout('margin', event.target.value)}><option value="normal">Normal · 20 mm</option><option value="narrow">Narrow · 10 mm</option><option value="wide">Wide · 30 mm</option></select></label>
        </div>
      </div>
      <fieldset className="editor-view">
        <legend>Editor view</legend>
        <div className="view-options">
          <label><input type="radio" name="editor-view" value="pages" checked={showPages} onChange={() => changeEditorView(true)} /><Icon name="pages" /><span>Page guides</span></label>
          <label><input type="radio" name="editor-view" value="continuous" checked={!showPages} onChange={() => changeEditorView(false)} /><Icon name="continuous" /><span>Continuous</span></label>
        </div>
        <p>Numbered guides mark approximate page breaks. Print preview shows the final pagination.</p>
      </fieldset>
      <div className="print-note"><strong>Printing in dark mode</strong><p>Enable background graphics and turn off browser headers and footers for a PDF that matches your page.</p></div>
      <footer className="dialog-footer"><span>Changes save automatically</span><button className="primary-button" onClick={() => setPanel(null)}>Done</button></footer>
    </Dialog>}
    <input ref={fileRef} type="file" accept="application/json,.json" aria-label="Import backup file" hidden disabled={busy || loading} onChange={importFile} />
    {versions !== null && <Dialog title="Recovery" className="recovery-dialog" onClose={() => setVersions(null)}><section className="recovery-panel" aria-label="Recovery versions">
      <p>Earlier saves of <strong>{currentDocument.name}</strong>. The previous 20 saves and the last nonempty save stay on this device.</p>
      <button onClick={exportRecoveryData}>Export recovery data</button>
      {!versions.entries.length && <p>No recovery versions are available yet.</p>}
      <ul>{versions.entries.map(version => {
        let document
        try { document = validateDocument(version.document) } catch { /* Keep damaged versions available in the raw export. */ }
        return <li key={version.id}>
          <span>{version.label || 'Previous save'} · {new Date(version.savedAt).toLocaleString()} · version {version.revision}</span>
          <button disabled={!document || busy} onClick={() => {
            if (versions.documentId !== activeRef.current.id) return
            if (window.confirm('Restore this version? The current saved version will remain in Recovery.')) replaceDocument(() => document)
          }}>Restore</button>
          <button disabled={!document} onClick={() => downloadJSON(createBackup(document), `epigrams-version-${version.revision}.json`)}>Export version</button>
        </li>
      })}</ul>
    </section></Dialog>}
    <main ref={hostRef} className="editor-host" aria-busy={!ready || busy} />
  </div>
}
