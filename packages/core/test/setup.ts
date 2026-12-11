// Tests run offline: the global fetch reaches the core under test on the loopback address and
// nothing else. Code that fetches from the network takes its fetch as an option, and tests pass
// a fake; a test that reached for the real network would fail here instead of going out.
const realFetch = globalThis.fetch

globalThis.fetch = (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
  const url = new URL(input instanceof Request ? input.url : String(input))
  if (url.hostname !== '127.0.0.1' && url.hostname !== 'localhost') {
    return Promise.reject(new Error(`Tests run offline: refused a request to ${url.hostname}`))
  }
  return realFetch(input, init)
}
