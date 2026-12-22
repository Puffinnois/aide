/** The loopback addresses, and the one name that always means them. Any other name is refused before it is looked up. */
export const isLoopback = (host: string): boolean => /^(?:localhost|127(?:\.\d{1,3}){3}|\[?::1\]?)$/i.test(host)

/** The connections the guard in setup.ts refused during the current test. One left here fails the test. */
export const refusedHosts: string[] = []
