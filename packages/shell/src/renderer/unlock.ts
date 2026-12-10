interface UnlockApi {
  mode: 'create' | 'enter'
  /** Resolves with an error message, or null once the passphrase was accepted. */
  submit(passphrase: string): Promise<string | null>
}

const api = (window as unknown as { aideUnlock: UnlockApi }).aideUnlock

function byId<T extends HTMLElement>(id: string): T {
  return document.getElementById(id) as T
}

const form = byId<HTMLFormElement>('form')
const passphrase = byId<HTMLInputElement>('passphrase')
const confirmInput = byId<HTMLInputElement>('confirm')
const submit = byId<HTMLButtonElement>('submit')
const error = byId<HTMLParagraphElement>('error')

if (api.mode === 'create') {
  byId('title').textContent = 'Choose a passphrase'
  byId('intro').textContent =
    'No system keychain is available, so your data is encrypted with a passphrase. It cannot be recovered if you forget it.'
  byId('confirm-row').hidden = false
  confirmInput.required = true
  submit.textContent = 'Create'
}

form.addEventListener('submit', async (event) => {
  event.preventDefault()
  error.textContent = ''
  if (api.mode === 'create' && passphrase.value !== confirmInput.value) {
    error.textContent = 'The passphrases do not match.'
    return
  }
  submit.disabled = true
  submit.textContent = 'Unlocking…'
  const message = await api.submit(passphrase.value)
  if (message === null) return
  error.textContent = message
  submit.disabled = false
  submit.textContent = api.mode === 'create' ? 'Create' : 'Unlock'
  passphrase.select()
})
