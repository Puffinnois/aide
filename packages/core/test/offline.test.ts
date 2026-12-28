// The guard that keeps every other test off the network (setup.ts).
import http from 'node:http'
import net from 'node:net'
import tls from 'node:tls'
import { afterEach, describe, expect, it } from 'vitest'
import { isLoopback, refusedHosts } from './offline.js'

describe('the offline guard', () => {
  const open: net.Server[] = []
  afterEach(() => open.splice(0).forEach((s) => s.close()))

  it('refuses every way to open a connection elsewhere', async () => {
    // 192.0.2.1 is reserved for documentation: it would go nowhere even without the guard.
    const tries = [
      () => net.connect(993, 'imap.provider.example'),
      () => net.connect({ host: '192.0.2.1', port: 993 }),
      () => new net.Socket().connect(993, 'imap.provider.example'),
      () => new net.Socket().connect({ host: '::2', port: 1 }),
      () => tls.connect({ host: 'imap.provider.example', port: 993 }),
      () => tls.connect(993, '192.0.2.1'),
      () => http.get('http://provider.example/'),
    ]
    for (const attempt of tries) expect(attempt).toThrow(/Tests run offline: refused a connection/)
    // Taken here, or the guard would fail this test too.
    expect(refusedHosts.splice(0)).toHaveLength(tries.length)
    await expect(fetch('https://provider.example/')).rejects.toThrow(/Tests run offline/)
  })

  it('lets the loopback address through', async () => {
    const server = net.createServer((s) => s.end('hello')).listen(0, '127.0.0.1')
    open.push(server)
    await new Promise((resolve) => server.once('listening', resolve))
    const { port } = server.address() as net.AddressInfo
    for (const socket of [net.connect(port, '127.0.0.1'), net.connect({ port }), net.connect({ host: 'localhost', port })]) {
      const said = await new Promise((resolve, reject) => socket.once('data', (d) => resolve(String(d))).once('error', reject))
      expect(said).toBe('hello')
    }
    expect(['127.0.0.1', '127.1.2.3', '::1', '[::1]', 'LOCALHOST'].every(isLoopback)).toBe(true)
    expect(['127.0.0.1.example', 'localhost.example', '0.0.0.0', '128.0.0.1', ''].some(isLoopback)).toBe(false)
  })
})
