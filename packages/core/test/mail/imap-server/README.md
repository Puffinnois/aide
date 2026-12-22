# The scripted IMAP server

Speaks enough IMAP4rev1 for Aide's connector, on `127.0.0.1` and a port the system chooses. It uses nothing outside Node and `test/fixtures/`, so the end-to-end test can start it as well.

```ts
const server = await ImapTestServer.start({ security: 'starttls' }) // or 'tls' (default), 'none'
const uid = server.addFixture('newsletter', { receivedAt: new Date('2026-12-10T08:00:00Z') })
// connect to server.host and server.port, trusting TEST_CA, as TEST_USER with TEST_PASSWORD
await server.close()
```

**It answers** CAPABILITY, STARTTLS, ID, LOGIN, AUTHENTICATE PLAIN and XOAUTH2, NAMESPACE, LIST, LSUB, EXAMINE, SELECT, UID SEARCH (`ALL`, `SINCE`, `UID`), UID FETCH (`UID`, `INTERNALDATE`, `RFC822.SIZE`, `BODYSTRUCTURE`, `BODY[…]` and `BODY.PEEK[…]` with a partial), IDLE, NOOP and LOGOUT. AUTHENTICATE XOAUTH2 accepts the tokens in the option `accessTokens` for `user`, and refuses any other in two steps, as Microsoft and Google do: the reason as base64 JSON in a continuation, then `NO`. Anything else gets `BAD`, and is recorded all the same.

**The inbox:** `add(raw)`, `addFixture(name)` and `expunge(uid)` reach a client in IDLE at once, and any other client at its next NOOP. `resetUids(validity)` renumbers everything under a new UID validity, which the next EXAMINE shows. `raw(uid)` is the message as sent, with CRLF line ends.

**What a test can check:** `commands` has every command received, with its arguments, over every connection. `signIns` has what each sign-in sent, and whether it was over TLS. `wasMarkedSeen(uid)` tells if a fetch forgot to PEEK. `openConnections` counts the clients.

**What a test can script:** `script(name, what, times = 1)` replaces the answer to the next commands of that name:

- `{ reply: 'NO [ALERT] Your account is not enabled for IMAP use.' }`, with `before` for untagged lines;
- `{ drop: true }`, or `{ drop: true, afterBytes: 300 }` to cut in the middle of the normal answer;
- `{ hang: true }` for a server that never answers.

`dropAll()` cuts every connection. The options `capabilities`, `greeting`, `certificate` and `maxVersion` cover the rest.

**No sleeping:** `untilIdle()` resolves when a client is waiting in IDLE, and `until(condition)` is checked again after each command and each closed connection.

## The token endpoint

`token-endpoint.ts` is Microsoft's side of the Outlook sign-in, over HTTP on `127.0.0.1`. The test plays the browser.

```ts
const microsoft = await TokenTestServer.start()
const imap = await ImapTestServer.start({ accessTokens: microsoft.accessTokens })
// createMicrosoftSignIn({ …, endpoints: { authorize: MICROSOFT_AUTHORIZE_URL, token: microsoft.url }, shippedApplicationId: a fake one })
const signIn = await signIns.start({ address: TEST_USER })
await fetch(microsoft.authorize(signIn.authorizeUrl)) // the user signed in: the browser comes back
```

**It checks** the client, the redirect and the PKCE verifier against the page the code was given for, and takes a code once. Each refresh replaces the refresh token, unless `rotates` is false. What it gives out is `fake-code-1-value`, `fake-access-2-value` and so on; `secrets` lists it all, for a test that looks for leaks.

**What a test can script:** `script(…)` replaces the next answer: `{ status, body }`, `{ hang: true }` or `{ drop: true }`. `revoke()` refuses the refresh token from then on. `accessTokens.clear()` makes the mail server refuse the tokens it accepted. `expiresIn` is the life announced, in seconds. `callbackUrl(page, { error: 'access_denied' })` is the browser coming back with something else than a code.

**What a test can check:** `requests` has the form of each request, and `untilRequests(n)` waits for one without sleeping.
