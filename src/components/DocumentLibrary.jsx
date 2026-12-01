import { useState } from 'react'
import Dialog from './Dialog'
import Icon from './Icon'

export default function DocumentLibrary({ documents, currentId, busy, onClose, onOpen, onCreate, onRename }) {
  const [newName, setNewName] = useState('')
  const [renaming, setRenaming] = useState(null)
  const [name, setName] = useState('')
  const [error, setError] = useState('')

  async function run(action) {
    setError('')
    try { await action() } catch (error) { setError(error.message) }
  }

  return <Dialog title="Documents" className="library-dialog" dismissible={!busy} onClose={onClose}>
    <p className="dialog-description">Separate spaces for your writing. Saved on this device.</p>
    {error && <p role="alert" className="library-error">{error}</p>}
    <ul className="document-list">
      {documents.map(document => <li key={document.id}>
        {renaming === document.id ? <form className="document-name-form" onSubmit={event => {
          event.preventDefault()
          run(async () => { await onRename(document.id, name); setRenaming(null) })
        }}>
          <label>Document name<input autoFocus value={name} maxLength={80} required disabled={busy} onChange={event => setName(event.target.value)} /></label>
          <div><button type="button" disabled={busy} onClick={() => setRenaming(null)}>Cancel</button><button className="primary-button" disabled={busy || !name.trim()}>Save name</button></div>
        </form> : <>
          <button className="document-entry" aria-label={`Open ${document.name}`} aria-current={document.id === currentId ? 'true' : undefined} disabled={busy} onClick={() => run(() => onOpen(document.id))}>
            <Icon name="page" /><span><strong>{document.name}</strong><small>{document.id === currentId ? 'Current document' : 'Open document'}</small></span>
          </button>
          <button className="rename-button" aria-label={`Rename ${document.name}`} disabled={busy} onClick={() => { setRenaming(document.id); setName(document.name); setError('') }}><Icon name="rename" /></button>
        </>}
      </li>)}
    </ul>
    <form className="new-document-form" onSubmit={event => { event.preventDefault(); run(() => onCreate(newName)) }}>
      <label>New document<input placeholder="Give your document a name" value={newName} maxLength={80} required disabled={busy} onChange={event => setNewName(event.target.value)} /></label>
      <button className="primary-button" disabled={busy || !newName.trim()}><Icon name="plus" />Create document</button>
    </form>
  </Dialog>
}
