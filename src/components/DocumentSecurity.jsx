import { useState } from 'react'
import Dialog from './Dialog'
import Icon from './Icon'

export default function DocumentSecurity({ mode, name, protectedDocument, cleanupPending, busy, onClose, onSubmit, onDisable, onCleanup }) {
  const [passphrase, setPassphrase] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [acknowledged, setAcknowledged] = useState(false)
  const [error, setError] = useState('')
  const unlocking = mode === 'unlock' || mode === 'import'
  const title = mode === 'import' ? 'Unlock backup' : unlocking ? 'Unlock document' : 'Document security'
  async function run(action) {
    setError('')
    try { await action() } catch (error) { setError(error.message) }
  }
  return <Dialog title={title} className="security-dialog" dismissible={!busy} onClose={onClose}>
    <div className="security-intro"><span className="security-emblem"><Icon name="lock" /></span><div><strong>{name}</strong><p>{unlocking ? 'Enter the passphrase to continue.' : protectedDocument ? 'Content and backups are encrypted.' : 'Add a private key to your writing.'}</p></div></div>
    {error && <p className="library-error" role="alert">{error}</p>}
    {cleanupPending ? <>
      <div className="security-note"><strong>Older copies still need protection</strong><p>Close other Epigrams tabs, then finish encrypting the original app’s stored copies. Your current document is already encrypted. Keep this passphrase to unlock it.</p></div>
      <button className="primary-button" disabled={busy} onClick={() => run(onCleanup)}>{busy ? 'Protecting older copies…' : 'Finish protecting older copies'}</button>
    </> : <form className="security-form" onSubmit={event => {
      event.preventDefault()
      if (!unlocking && passphrase !== confirmation) { setError('The passphrases do not match.'); return }
      run(() => onSubmit(passphrase))
    }}>
      {!unlocking && <div className="security-note"><p>Encrypt text, images, layout and recovery history on this device. Backups will require the same passphrase.</p><p>Names and save times stay visible. Keys are held only in this tab’s memory. Refresh, switch documents or use Lock to forget the key.</p></div>}
      <label>{unlocking ? 'Passphrase' : protectedDocument ? 'New passphrase' : 'Choose a passphrase'}<input type="password" autoComplete={unlocking ? 'current-password' : 'new-password'} autoFocus required minLength={unlocking ? undefined : 12} maxLength={1024} value={passphrase} disabled={busy} onChange={event => setPassphrase(event.target.value)} /></label>
      {!unlocking && <>
        <small>Use at least 12 characters. Several unrelated words work well. Save it in your password manager.</small>
        <label>Confirm passphrase<input type="password" autoComplete="new-password" required value={confirmation} disabled={busy} onChange={event => setConfirmation(event.target.value)} /></label>
        <label className="security-consent"><input type="checkbox" checked={acknowledged} required disabled={busy} onChange={event => setAcknowledged(event.target.checked)} /><span>I have saved my passphrase. Forgotten passphrases cannot be reset or recovered.</span></label>
        <small>Close older Epigrams tabs before enabling encryption. Previously downloaded files and PDFs remain unchanged.</small>
      </>}
      {mode === 'import' && <p className="security-note">A protected backup stays encrypted when imported into an unprotected document. If this document is already protected, it keeps its own passphrase.</p>}
      <footer className="security-actions"><button type="button" disabled={busy} onClick={onClose}>Cancel</button><button className="primary-button" disabled={busy || !passphrase || (!unlocking && !acknowledged)}>{busy ? 'Working…' : unlocking ? 'Unlock' : protectedDocument ? 'Change passphrase' : 'Encrypt document'}</button></footer>
    </form>}
    {!unlocking && protectedDocument && !cleanupPending && <div className="security-remove"><p>Prefer a document without a passphrase?</p><button disabled={busy} onClick={() => run(onDisable)}>Remove encryption</button></div>}
  </Dialog>
}
