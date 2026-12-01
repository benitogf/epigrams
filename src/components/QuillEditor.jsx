import { useRef, useEffect, useState } from 'react'
import Quill from 'quill'
import Dialog from './Dialog'
import DocumentLibrary from './DocumentLibrary'
import DocumentSecurity from './DocumentSecurity'
import { createProtection, decryptValue, exportBackup, importBackup, readBackupEnvelope, isEncrypted, isProtected, verifyProtection } from '../lib/encryption'
import Icon from './Icon'
import 'quill/dist/quill.snow.css'
import { DEFAULT_LAYOUT, MARGINS, pageDimensions, validateDocument } from '../lib/document'
import { changeProtection, finishLegacyProtection, DEFAULT_DOCUMENT_ID, initializeDocuments, createDocument, getDocument, listDocuments, renameDocument, exportStoredData, listRecoveryVersions, saveDocument } from '../lib/documentStore'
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
  const [unlocked, setUnlocked] = useState(false)
  const [protectedDocument, setProtectedDocument] = useState(false)
  const [cleanupPending, setCleanupPending] = useState(false)
  const [pendingImport, setPendingImport] = useState(null)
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
      const record = await saveDocument(session.id, document, session.revision, undefined, session.protection)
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
    activeRef.current = { id: record.documentId, revision: record.revision, protection: null }
    saveQueueRef.current = Promise.resolve()
    setUnlocked(false)
    setProtectedDocument(isProtected(record))
    setCleanupPending(!!record.legacyCleanupPending)
    setPendingImport(null)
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
    if (isProtected(record)) { setStatus('Locked'); return }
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
      activeRef.current = { id: null, revision: null, protection: null }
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

  async function replaceDocument(prepareDocument, propagateError = false) {
    if (replacingRef.current) return
    try { return await withEditorLocked(async () => {
      const prepared = await prepareDocument()
      if (!prepared) return
      const document = prepared.importedDocument || prepared
      const importedProtection = prepared.protection || null
      if (!initializedRef.current) {
        await initializeDocuments(undefined, async () => document, importedProtection)
        initializedRef.current = true
        const record = await getDocument(DEFAULT_DOCUMENT_ID)
        activeRef.current = { id: record.documentId, revision: record.revision, protection: importedProtection }
        setProtectedDocument(isProtected(record))
        setUnlocked(!!importedProtection)
        setCleanupPending(!!record.legacyCleanupPending)
        if (record.legacyCleanupPending) {
          await finishLegacyProtection(record.documentId, importedProtection)
          setCleanupPending(false)
        }
        setCurrentDocument({ id: record.documentId, name: record.name })
      }
      await flushSave()
      if (importedProtection && !activeRef.current.protection) await applyProtection(importedProtection)
      const generation = ++generationRef.current
      await queueSave(document, generation)
      displayDocument(document)
      setVersions(null)
      return true
    }) } catch (error) { if (propagateError) throw error; showError(error) }
  }

  async function importFile(event) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    await replaceDocument(async () => {
      if (file.size > 50 * 1024 * 1024) throw new Error('Choose a backup smaller than 50 MB.')
      const text = await file.text()
      if (isEncrypted(readBackupEnvelope(text))) { setPendingImport(text); setPanel('import'); return }
      const imported = await importBackup(text)
      if (!window.confirm(`Replace “${currentDocument.name}” with the backup? Its current saved version will remain in Recovery.`)) return
      return imported.document
    })
  }

  async function importUnlockedBackup(passphrase) {
    const imported = await replaceDocument(async () => {
      const imported = await importBackup(pendingImport, passphrase)
      if (!window.confirm(`Replace “${currentDocument.name}” with the backup? Its current saved version will remain in Recovery.`)) return
      return { importedDocument: imported.document, protection: imported.protection }
    }, true)
    if (imported) { setPendingImport(null); setPanel(null) }
  }

  async function exportVersion(document, filename) {
    const session = activeRef.current
    try {
      const latest = await getDocument(session.id)
      if (isProtected(latest) && !session.protection) throw new Error('This document was encrypted in another tab. Unlock it before exporting a backup.')
      downloadJSON(await exportBackup(document, session.protection), filename)
    } catch (error) { showError(error) }
  }

  function exportDocument() {
    const name = currentDocument.name.replace(/[^\p{L}\p{N}_-]+/gu, '-').slice(0, 80)
    try { return exportVersion(readEditorDocument(), `epigrams-${name}-${new Date().toISOString().slice(0, 10)}.json`) } catch (error) { showError(error) }
  }

  async function applyProtection(nextProtection) {
    const session = activeRef.current
    const record = await changeProtection(session.id, session.revision, session.protection, nextProtection)
    session.revision = record.revision
    session.protection = nextProtection
    setProtectedDocument(!!nextProtection)
    setUnlocked(!!nextProtection)
    setCleanupPending(!!record.legacyCleanupPending)
    setVersions(null)
    if (record.legacyCleanupPending) {
      try {
        await finishLegacyProtection(session.id, nextProtection)
        setCleanupPending(false)
      } catch { throw new Error('Your document is encrypted, but older copies still need protection. Keep your passphrase. Open Document security to finish protecting older copies.') }
    }
  }

  async function changeDocumentProtection(passphrase) {
    await withEditorLocked(async () => {
      await flushSave()
      const protection = await createProtection(passphrase)
      await applyProtection(protection)
      setPanel(null)
    })
  }

  async function removeProtection() {
    if (!window.confirm('Remove encryption? This document, its recovery history and future backups will be readable without a passphrase. Existing encrypted exports still need their original passphrase.')) return
    await withEditorLocked(async () => { await flushSave(); await applyProtection(null); setPanel(null) })
  }

  async function finishProtection() {
    await withEditorLocked(async () => {
      await finishLegacyProtection(activeRef.current.id, activeRef.current.protection)
      setCleanupPending(false)
      setPanel(null)
    })
  }

  async function unlockDocument(passphrase) {
    await withEditorLocked(async () => {
      const record = await getDocument(activeRef.current.id)
      const protection = await createProtection(passphrase, record.keyCheck || record.document)
      await verifyProtection(record, protection)
      activeRef.current = { id: record.documentId, revision: record.revision, protection }
      setCleanupPending(!!record.legacyCleanupPending)
      setUnlocked(true)
      try {
        displayDocument(validateDocument(await decryptValue(record.document, protection)))
        setStatus('Saved')
      } catch {
        setPanel(null)
        showError(new Error('This encrypted save is damaged. Open Recovery to restore an earlier version, or import a backup.'))
        return
      }
      setError('')
      setPanel(record.legacyCleanupPending ? 'security' : null)
    })
  }

  async function lockDocument() {
    try { await withEditorLocked(async () => {
      await flushSave()
      activateDocument(await getDocument(activeRef.current.id))
      setPanel(null)
    }) } catch (error) { showError(error) }
  }

  async function showRecovery() {
    const session = activeRef.current
    try {
      const entries = await listRecoveryVersions(session.id, undefined, session.protection)
      if (activeRef.current === session) setVersions({ documentId: session.id, entries })
    } catch (error) { showError(error) }
  }

  async function exportRecoveryData() {
    try {
      if (cleanupPending) throw new Error('Finish protecting older copies in Document security before exporting recovery data.')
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
        {protectedDocument && <button className="protection-shortcut" disabled={busy} aria-label={unlocked ? 'Lock document' : 'Unlock document'} onClick={() => unlocked ? lockDocument() : setPanel('unlock')}><Icon name="lock" /><span>{unlocked ? 'Lock' : 'Unlock'}</span></button>}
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
        <button aria-label="Import backup" disabled={busy || loading || (protectedDocument && !unlocked)} onClick={() => { setPanel(null); fileRef.current.click() }}><Icon name="upload" /><span>Import backup</span><small>Open a previously exported document</small></button>
        <button aria-label="Recovery" disabled={busy || loading || (protectedDocument && !unlocked)} onClick={() => { setPanel(null); showRecovery() }}><Icon name="history" /><span>Recovery</span><small>Browse and restore earlier saves</small></button>
        <button aria-label="Document security" disabled={busy || loading || (!ready && !unlocked)} onClick={() => setPanel('security')}><Icon name="lock" /><span>Document security</span><small>{protectedDocument ? 'Manage this document’s passphrase' : 'Optional encryption and private backups'}</small></button>
        <div className="menu-divider" />
        <button aria-label="Page setup" disabled={!ready || busy} onClick={() => setPanel('settings')}><Icon name="page" /><span>Page setup</span><small>Paper, margins and editor view</small></button>
        <button aria-label="Print / PDF" disabled={!ready || busy} onClick={() => { setPanel(null); printDocument() }}><Icon name="print" /><span>Print / PDF</span><small>{protectedDocument ? 'Printed pages and PDFs are not encrypted' : 'Print with your document’s layout'}</small></button>
      </div>
    </Dialog>}
    {['security', 'unlock', 'import'].includes(panel) && <DocumentSecurity key={panel} mode={panel} name={currentDocument.name} protectedDocument={protectedDocument} cleanupPending={panel === 'security' && cleanupPending} busy={busy} onClose={() => { setPanel(null); setPendingImport(null) }} onSubmit={panel === 'unlock' ? unlockDocument : panel === 'import' ? importUnlockedBackup : changeDocumentProtection} onDisable={removeProtection} onCleanup={finishProtection} />}
    {panel === 'documents'  && <DocumentLibrary documents={documents} currentId={currentDocument.id} busy={busy} onClose={() => setPanel(null)} onOpen={id => openDocument(() => getDocument(id))} onCreate={name => openDocument(() => createDocument(name))} onRename={changeDocumentName} />}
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
    <input ref={fileRef} type="file" accept="application/json,.json" aria-label="Import backup file" hidden disabled={busy || loading || (protectedDocument && !unlocked)} onChange={importFile} />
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
          <button disabled={!document} onClick={() => exportVersion(document, `epigrams-version-${version.revision}.json`)}>Export version</button>
        </li>
      })}</ul>
    </section></Dialog>}
    {protectedDocument && !unlocked && <section className="locked-document"><span className="security-emblem"><Icon name="lock" /></span><h1>{currentDocument.name}</h1><p>This document is encrypted.</p><button className="primary-button" disabled={busy} onClick={() => setPanel('unlock')}>Unlock document</button><button disabled={busy} onClick={exportRecoveryData}>Export encrypted recovery data</button></section>}
    <main hidden={protectedDocument && !unlocked} ref={hostRef} className="editor-host" aria-busy={!ready || busy} />
  </div>
}
