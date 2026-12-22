# Test-only certificates

Invented for the tests of the mail connector. Nothing trusts them, and nothing outside the tests may use them. The private key is public on purpose: it is in the repository, so it protects nothing.

| File | What it is |
|---|---|
| `ca.pem` | The authority that signed the others. Its own key was deleted after signing, so nobody can sign with it. A test hands it to the connector as the only authority to trust. |
| `server.pem` | For `localhost` and `127.0.0.1`, valid until November 2100. |
| `wrong-host.pem` | Same, but for `other.example`: refused on the loopback address. |
| `expired.pem` | For `localhost` and `127.0.0.1`, expired since February 2020. |
| `server-key.pem` | The private key of those three (EC P-256). |

They are committed because Node cannot make a certificate by itself, and the machines the tests run on may not have `openssl` in their path.
