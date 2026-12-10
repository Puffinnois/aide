import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

// The interface's origin includes the port, and browser storage is per origin.
// Reusing the same port keeps that storage across launches.
const file = (dataDir: string) => join(dataDir, 'port.json')

export function storedPort(dataDir: string): number {
  try {
    const port: unknown = JSON.parse(readFileSync(file(dataDir), 'utf8')).port
    return typeof port === 'number' && Number.isInteger(port) && port > 1023 && port < 65536 ? port : 0
  } catch {
    return 0
  }
}

export function storePort(dataDir: string, port: number): void {
  try {
    writeFileSync(file(dataDir), JSON.stringify({ port }))
  } catch {
    // Not fatal: the next launch just picks a new port.
  }
}
