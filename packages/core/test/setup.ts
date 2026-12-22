// Tests run offline: the core under test is reached on the loopback address, and nothing else is.
// Code that uses the network takes its fetch or its connector as an option, and tests pass a
// fake; one that reached for the real network fails here instead of going out. Two guards: fetch,
// refused with a clear message, and under it every TCP connection of the process (net, tls, http,
// and fetch itself). A process a test starts is not covered.
import { Socket } from 'node:net'
import { afterEach } from 'vitest'
import { isLoopback, refusedHosts } from './offline.js'

const realFetch = globalThis.fetch

globalThis.fetch = (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
  const url = new URL(input instanceof Request ? input.url : String(input))
  if (!isLoopback(url.hostname)) {
    return Promise.reject(new Error(`Tests run offline: refused a request to ${url.hostname}`))
  }
  return realFetch(input, init)
}

type Connect = (this: Socket, ...args: unknown[]) => Socket
const realConnect = Socket.prototype.connect as unknown as Connect

/** Where `socket.connect(...)` would go: undefined for a pipe or a Unix socket, which stay on the machine. */
function target(args: unknown[]): string | undefined {
  // net.connect hands over its arguments as one array.
  const [first, second] = Array.isArray(args[0]) ? (args[0] as unknown[]) : args
  if (typeof first === 'object' && first !== null) {
    const { host, path } = first as { host?: unknown; path?: unknown }
    return path ? undefined : String(host || 'localhost')
  }
  if (typeof first === 'string' && !/^\d+$/.test(first)) return undefined
  return typeof second === 'string' ? second : 'localhost'
}

Socket.prototype.connect = function (this: Socket, ...args: unknown[]): Socket {
  const host = target(args)
  if (host !== undefined && !isLoopback(host)) {
    refusedHosts.push(host)
    throw new Error(`Tests run offline: refused a connection to ${host}`)
  }
  return realConnect.apply(this, args)
} as typeof Socket.prototype.connect

// The code under test may catch that error, or turn it into one of its own: the test fails anyway.
afterEach(() => {
  const hosts = refusedHosts.splice(0)
  if (hosts.length > 0) throw new Error(`Tests run offline: this test tried to connect to ${hosts.join(', ')}`)
})
