import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/inter'
import '@fontsource-variable/space-grotesk'
import './styles/tokens.css'
import './styles.css'
import './styles/ui.css'
import './styles/views.css'
import './i18n'
import App from './App'
import { StoreProvider } from './lib/StoreProvider'
import { SettingsProvider } from './lib/SettingsProvider'
import { CoreProvider } from './lib/connection'
import { createQueryClient } from './lib/queryClient'
import { createCoreClient, resolveEndpoint } from './lib/core'
import { ProblemStore } from './lib/problems'

const endpoint = resolveEndpoint()
const client = endpoint ? createCoreClient(endpoint) : null
const problems = new ProblemStore()
const queryClient = createQueryClient(problems)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <CoreProvider client={client} queryClient={queryClient} problems={problems}>
      <SettingsProvider>
        <StoreProvider>
          <App />
        </StoreProvider>
      </SettingsProvider>
    </CoreProvider>
  </StrictMode>,
)
