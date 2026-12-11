import { EventEmitter } from 'node:events'
import { utilityProcess, type UtilityProcess } from 'electron'

export interface CoreEndpoint {
  port: number
  token: string
}

export type CoreStatus = 'starting' | 'running' | 'restarting' | 'stopped' | 'failed'

export class CoreStartError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message)
  }
}

type CoreMessage =
  | { type: 'ready'; port: number; token: string }
  | { type: 'error'; code: string; message: string }

/**
 * The shell's environment minus its own AIDE_ variables: the core gets only the ones the shell
 * sets on purpose, never a stray one from the user's shell.
 */
export function inheritedEnv(): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [name, value] of Object.entries(process.env)) {
    if (value !== undefined && !name.startsWith('AIDE_')) env[name] = value
  }
  return env
}

const READY_TIMEOUT_MS = 30_000
const SHUTDOWN_TIMEOUT_MS = 5_000

interface CoreEvents {
  status: [CoreStatus]
  restarted: [CoreEndpoint]
  failed: [Error]
}

/**
 * Runs the core as an Electron utility process. A crash after a successful start is restarted once;
 * a second crash is reported through `failed`.
 */
export class CoreProcess extends EventEmitter<CoreEvents> {
  #child: UtilityProcess | null = null
  #stopping = false
  #restarted = false
  #status: CoreStatus = 'stopped'

  constructor(
    private readonly entry: string,
    private readonly env: Record<string, string>,
    private readonly token: string,
  ) {
    super()
  }

  get status(): CoreStatus {
    return this.#status
  }

  start(): Promise<CoreEndpoint> {
    this.#setStatus(this.#restarted ? 'restarting' : 'starting')
    const child = utilityProcess.fork(this.entry, [], {
      env: this.env,
      serviceName: 'Aide Core',
      stdio: 'inherit',
    })
    this.#child = child

    return new Promise<CoreEndpoint>((resolve, reject) => {
      let settled = false
      const settle = (error: Error | null, endpoint?: CoreEndpoint) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        if (error) {
          child.kill()
          this.#setStatus('failed')
          reject(error)
        } else {
          this.#setStatus('running')
          resolve(endpoint!)
        }
      }
      const timer = setTimeout(
        () => settle(new CoreStartError('timeout', `The core did not become ready within ${READY_TIMEOUT_MS / 1000} s.`)),
        READY_TIMEOUT_MS,
      )

      child.on('message', (message: CoreMessage) => {
        if (message.type === 'ready') {
          if (message.token !== this.token) {
            settle(new CoreStartError('token_mismatch', 'The core reported a different token than it was given.'))
          } else {
            settle(null, { port: message.port, token: message.token })
          }
        } else if (message.type === 'error') {
          settle(new CoreStartError(message.code, message.message))
        }
      })

      child.once('exit', (code) => {
        if (this.#child === child) this.#child = null
        if (!settled) {
          settle(new CoreStartError('exited', `The core exited during start (code ${code}).`))
        } else if (!this.#stopping) {
          this.#onCrash(code)
        }
      })
    })
  }

  #onCrash(code: number): void {
    if (this.#restarted) {
      this.#setStatus('failed')
      this.emit('failed', new Error(`The core stopped unexpectedly again (code ${code}).`))
      return
    }
    this.#restarted = true
    this.start().then(
      (endpoint) => this.emit('restarted', endpoint),
      (error: Error) => this.emit('failed', error),
    )
  }

  /**
   * Asks the core to shut down, and kills it if it has not exited within `timeoutMs`. The core
   * stops its watcher first, which lets the file being imported finish, then closes the database
   * (packages/core/src/main.ts, shutdown).
   */
  async stop(timeoutMs = SHUTDOWN_TIMEOUT_MS): Promise<void> {
    this.#stopping = true
    const child = this.#child
    if (!child) return
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        child.kill()
        resolve()
      }, timeoutMs)
      child.once('exit', () => {
        clearTimeout(timer)
        resolve()
      })
      child.postMessage({ type: 'shutdown' })
    })
    this.#setStatus('stopped')
  }

  #setStatus(status: CoreStatus): void {
    this.#status = status
    this.emit('status', status)
  }
}
