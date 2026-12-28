// Answers recorded from a real core on Linux (temporary data folder, scripted mail servers on the
// loopback address, no network), for the mail client's tests: a Gmail mailbox added and read, its
// four emails acted on, a statement imported and undone, an Outlook sign-in cancelled then done,
// and mailboxes in each state. All data is invented. Recorded on 2026-12-21.
export const mailRecorded = {
  "presets": {
    "items": [
      {
        "provider": "outlook",
        "signInMode": "oauth",
        "server": {
          "host": "outlook.office365.com",
          "port": 993,
          "security": "tls"
        }
      },
      {
        "provider": "gmail",
        "signInMode": "password",
        "server": {
          "host": "imap.gmail.com",
          "port": 993,
          "security": "tls"
        }
      },
      {
        "provider": "fastmail",
        "signInMode": "password",
        "server": {
          "host": "imap.fastmail.com",
          "port": 993,
          "security": "tls"
        }
      },
      {
        "provider": "icloud",
        "signInMode": "password",
        "server": {
          "host": "imap.mail.me.com",
          "port": 993,
          "security": "tls"
        }
      },
      {
        "provider": "other",
        "signInMode": "password",
        "server": null
      }
    ]
  },
  "overviewSample": {
    "dataMode": "sample",
    "mailboxes": {
      "total": 0,
      "upToDate": 0
    },
    "needAttention": [],
    "lastEmailAt": null,
    "toRead": {
      "important": 0,
      "unsorted": 0
    },
    "latestImportant": [],
    "filtered": 0,
    "filteredDays": 30,
    "filteredSince": "2026-11-22T00:00:00.000Z",
    "categories": {
      "newsletter": 0,
      "promotion": 0,
      "automated": 0
    }
  },
  "mailSettings": {
    "backfillDays": 30,
    "microsoftClientId": null
  },
  "importance": {
    "show": {
      "newsletter": false,
      "promotion": false,
      "automated": true
    }
  },
  "wrongPassword": {
    "error": {
      "code": "MAIL_WRONG_PASSWORD",
      "message": "The mailbox could not be read: wrong-password"
    }
  },
  "added": {
    "id": "56c79c14-36f3-44c9-bace-a8590be2bbe8",
    "provider": "gmail",
    "address": "camille.roux@gmail.example",
    "signInMode": "password",
    "host": "imap.gmail.com",
    "port": 993,
    "security": "tls",
    "backfillDays": 30,
    "status": {
      "state": "syncing",
      "lastSyncedAt": null,
      "progress": null
    },
    "createdAt": "2026-12-22T03:38:31.264Z",
    "updatedAt": "2026-12-22T03:38:31.264Z",
    "emailCount": 0,
    "lastEmailAt": null
  },
  "alreadyAdded": {
    "error": {
      "code": "CONFLICT",
      "message": "This address is already added"
    }
  },
  "refused.app-password-required": {
    "error": {
      "code": "MAIL_APP_PASSWORD_REQUIRED",
      "message": "The mailbox could not be read: app-password-required"
    }
  },
  "refused.imap-disabled": {
    "error": {
      "code": "MAIL_IMAP_DISABLED",
      "message": "The mailbox could not be read: imap-disabled"
    }
  },
  "refused.certificate-refused": {
    "error": {
      "code": "MAIL_CERTIFICATE_REFUSED",
      "message": "The mailbox could not be read: certificate-refused"
    }
  },
  "refused.no-encryption": {
    "error": {
      "code": "MAIL_NO_ENCRYPTION",
      "message": "The mailbox could not be read: no-encryption"
    }
  },
  "refused.unreachable": {
    "error": {
      "code": "MAIL_UNREACHABLE",
      "message": "The mailbox could not be read: unreachable"
    }
  },
  "refused.server-error": {
    "error": {
      "code": "MAIL_SERVER_ERROR",
      "message": "The mailbox could not be read: server-error"
    }
  },
  "emailsPage": {
    "items": [
      {
        "id": "539798c5-10cf-4447-b15b-8cfa4c816303",
        "mailboxId": "56c79c14-36f3-44c9-bace-a8590be2bbe8",
        "from": {
          "name": "Claire Exemple",
          "address": "claire@cabinet.example"
        },
        "subject": "Deux documents",
        "receivedAt": "2026-12-22T02:38:31.000Z",
        "snippet": "Bonjour, Au sujet de Deux documents. Voir https://espace.cabinet.example/dossier",
        "attachments": [],
        "triage": {
          "stage": null,
          "group": "unsorted",
          "reason": null,
          "category": null
        },
        "status": "open"
      },
      {
        "id": "d23d6fd8-4b79-477a-96da-762c15d2ac36",
        "mailboxId": "56c79c14-36f3-44c9-bace-a8590be2bbe8",
        "from": {
          "name": "Thomas Exemple",
          "address": "thomas@amis.example"
        },
        "subject": "Samedi",
        "receivedAt": "2026-12-22T00:38:31.000Z",
        "snippet": "Bonjour, Au sujet de Samedi. Voir https://espace.cabinet.example/dossier",
        "attachments": [],
        "triage": {
          "stage": null,
          "group": "unsorted",
          "reason": null,
          "category": null
        },
        "status": "open"
      }
    ],
    "total": 4,
    "limit": 2,
    "nextCursor": "2026-12-22T00:38:31.000Z_d23d6fd8-4b79-477a-96da-762c15d2ac36"
  },
  "emailsLast": {
    "items": [
      {
        "id": "f1f6906b-2b83-47dd-812a-789caaceb176",
        "mailboxId": "56c79c14-36f3-44c9-bace-a8590be2bbe8",
        "from": {
          "name": "Banque Riveline",
          "address": "releves@banque-riveline.example"
        },
        "subject": "Votre relevé de novembre",
        "receivedAt": "2026-12-21T21:38:31.000Z",
        "snippet": "Votre relevé est joint.",
        "attachments": [
          {
            "index": 0,
            "name": "releve-novembre.csv",
            "type": "text/csv",
            "size": 88,
            "statement": {
              "state": "offered",
              "importRunId": null,
              "error": null
            }
          }
        ],
        "triage": {
          "stage": null,
          "group": "unsorted",
          "reason": null,
          "category": null
        },
        "status": "open"
      },
      {
        "id": "27726dd8-b22e-46d9-b0d9-b1816a099683",
        "mailboxId": "56c79c14-36f3-44c9-bace-a8590be2bbe8",
        "from": {
          "name": "Lettre du Jardin",
          "address": "lettre@jardin.example"
        },
        "subject": "Les semis de janvier",
        "receivedAt": "2026-12-21T18:38:31.000Z",
        "snippet": "Bonjour, Au sujet de Les semis de janvier. Voir https://espace.cabinet.example/dossier",
        "attachments": [],
        "triage": {
          "stage": 0,
          "group": "filtered",
          "reason": "list-unsubscribe",
          "category": "newsletter"
        },
        "status": "open"
      }
    ],
    "total": 4,
    "limit": 2,
    "nextCursor": null
  },
  "handled": {
    "id": "d23d6fd8-4b79-477a-96da-762c15d2ac36",
    "mailboxId": "56c79c14-36f3-44c9-bace-a8590be2bbe8",
    "from": {
      "name": "Thomas Exemple",
      "address": "thomas@amis.example"
    },
    "subject": "Samedi",
    "receivedAt": "2026-12-22T00:38:31.000Z",
    "snippet": "Bonjour, Au sujet de Samedi. Voir https://espace.cabinet.example/dossier",
    "attachments": [],
    "triage": {
      "stage": null,
      "group": "unsorted",
      "reason": null,
      "category": null
    },
    "status": "handled"
  },
  "corrected": {
    "id": "27726dd8-b22e-46d9-b0d9-b1816a099683",
    "mailboxId": "56c79c14-36f3-44c9-bace-a8590be2bbe8",
    "from": {
      "name": "Lettre du Jardin",
      "address": "lettre@jardin.example"
    },
    "subject": "Les semis de janvier",
    "receivedAt": "2026-12-21T18:38:31.000Z",
    "snippet": "Bonjour, Au sujet de Les semis de janvier. Voir https://espace.cabinet.example/dossier",
    "attachments": [],
    "triage": {
      "stage": 1,
      "group": "unsorted",
      "reason": "shown-by-user",
      "category": "newsletter"
    },
    "status": "open"
  },
  "statementPreview": {
    "status": "preview",
    "preview": {
      "header": [
        "Transaction Date",
        "Transaction",
        "Name",
        "Memo",
        "Amount"
      ],
      "headerLine": 1,
      "headerSignature": "transaction date|transaction|name|memo|amount",
      "rows": [
        {
          "line": 2,
          "cells": [
            "11/28/2026",
            "DEBIT",
            "SUPERMARCHE FICTIF",
            "",
            "-42.10"
          ],
          "date": "2026-11-28",
          "amountMinor": -4210,
          "description": "SUPERMARCHE FICTIF"
        }
      ],
      "currency": "CAD",
      "readableRows": 1,
      "skippedRows": 0,
      "inMinor": 0,
      "outMinor": -4210
    }
  },
  "statementImported": {
    "status": "imported",
    "run": {
      "id": "2b94d5ac-0362-47b9-967e-d8295b4b4334",
      "source": "email",
      "filename": "releve-novembre.csv",
      "fileHash": "774d7f8fbe7d7c1e79f2ea18356ab19bd08997fe984da846ce73816276fde34d",
      "format": "csv",
      "bankProfileId": "ca/tangerine",
      "status": "succeeded",
      "newCount": 1,
      "knownCount": 0,
      "conflictCount": 0,
      "warnings": [],
      "error": null,
      "accountIds": [
        "bd9a8f20-342f-4bd9-8fc1-63eab664f6d1"
      ],
      "startedAt": "2026-12-22T03:38:31.355Z",
      "finishedAt": "2026-12-22T03:38:31.355Z",
      "undoneAt": null
    },
    "accounts": [
      {
        "accountId": "bd9a8f20-342f-4bd9-8fc1-63eab664f6d1",
        "created": true,
        "currency": "CAD",
        "newCount": 1,
        "knownCount": 0,
        "conflictCount": 0,
        "anchorsAdded": 0,
        "firstDate": "2026-11-28",
        "lastDate": "2026-11-28"
      }
    ],
    "conflicts": [],
    "warnings": [],
    "bankProfileId": "ca/tangerine"
  },
  "emailDetail": {
    "email": {
      "id": "f1f6906b-2b83-47dd-812a-789caaceb176",
      "mailboxId": "56c79c14-36f3-44c9-bace-a8590be2bbe8",
      "from": {
        "name": "Banque Riveline",
        "address": "releves@banque-riveline.example"
      },
      "subject": "Votre relevé de novembre",
      "receivedAt": "2026-12-21T21:38:31.000Z",
      "snippet": "Votre relevé est joint.",
      "attachments": [
        {
          "index": 0,
          "name": "releve-novembre.csv",
          "type": "text/csv",
          "size": 88,
          "statement": {
            "state": "imported",
            "importRunId": "2b94d5ac-0362-47b9-967e-d8295b4b4334",
            "error": null,
            "newCount": 1
          }
        }
      ],
      "triage": {
        "stage": null,
        "group": "unsorted",
        "reason": null,
        "category": null
      },
      "status": "open",
      "messageId": "<st@riveline.example>",
      "to": [],
      "cc": [],
      "sentAt": "2026-12-10T08:00:00.000Z",
      "text": "Votre relevé est joint.",
      "textTruncated": false,
      "links": []
    },
    "contacts": [],
    "imports": [
      {
        "index": 0,
        "run": {
          "id": "2b94d5ac-0362-47b9-967e-d8295b4b4334",
          "source": "email",
          "filename": "releve-novembre.csv",
          "fileHash": "774d7f8fbe7d7c1e79f2ea18356ab19bd08997fe984da846ce73816276fde34d",
          "format": "csv",
          "bankProfileId": "ca/tangerine",
          "status": "succeeded",
          "newCount": 1,
          "knownCount": 0,
          "conflictCount": 0,
          "warnings": [],
          "error": null,
          "accountIds": [
            "bd9a8f20-342f-4bd9-8fc1-63eab664f6d1"
          ],
          "startedAt": "2026-12-22T03:38:31.355Z",
          "finishedAt": "2026-12-22T03:38:31.355Z",
          "undoneAt": null
        },
        "firstDate": "2026-11-28",
        "lastDate": "2026-11-28"
      }
    ]
  },
  "overviewLive": {
    "dataMode": "live",
    "mailboxes": {
      "total": 1,
      "upToDate": 1
    },
    "needAttention": [],
    "lastEmailAt": "2026-12-22T02:38:31.000Z",
    "toRead": {
      "important": 0,
      "unsorted": 3
    },
    "latestImportant": [],
    "filtered": 0,
    "filteredDays": 30,
    "filteredSince": "2026-11-22T00:00:00.000Z",
    "categories": {
      "newsletter": 1,
      "promotion": 0,
      "automated": 0
    }
  },
  "imports": {
    "items": [
      {
        "id": "2b94d5ac-0362-47b9-967e-d8295b4b4334",
        "source": "email",
        "filename": "releve-novembre.csv",
        "fileHash": "774d7f8fbe7d7c1e79f2ea18356ab19bd08997fe984da846ce73816276fde34d",
        "format": "csv",
        "bankProfileId": "ca/tangerine",
        "status": "succeeded",
        "newCount": 1,
        "knownCount": 0,
        "conflictCount": 0,
        "warnings": [],
        "error": null,
        "accountIds": [
          "bd9a8f20-342f-4bd9-8fc1-63eab664f6d1"
        ],
        "startedAt": "2026-12-22T03:38:31.355Z",
        "finishedAt": "2026-12-22T03:38:31.355Z",
        "undoneAt": null,
        "email": {
          "id": "f1f6906b-2b83-47dd-812a-789caaceb176",
          "from": {
            "name": "Banque Riveline",
            "address": "releves@banque-riveline.example"
          }
        }
      }
    ],
    "total": 1,
    "limit": 100,
    "offset": 0
  },
  "undone": {
    "id": "2b94d5ac-0362-47b9-967e-d8295b4b4334",
    "source": "email",
    "filename": "releve-novembre.csv",
    "fileHash": "774d7f8fbe7d7c1e79f2ea18356ab19bd08997fe984da846ce73816276fde34d",
    "format": "csv",
    "bankProfileId": "ca/tangerine",
    "status": "succeeded",
    "newCount": 1,
    "knownCount": 0,
    "conflictCount": 0,
    "warnings": [],
    "error": null,
    "accountIds": [],
    "startedAt": "2026-12-22T03:38:31.355Z",
    "finishedAt": "2026-12-22T03:38:31.355Z",
    "undoneAt": "2026-12-22T03:38:31.376Z",
    "email": null
  },
  "dismissed": {
    "id": "f1f6906b-2b83-47dd-812a-789caaceb176",
    "mailboxId": "56c79c14-36f3-44c9-bace-a8590be2bbe8",
    "from": {
      "name": "Banque Riveline",
      "address": "releves@banque-riveline.example"
    },
    "subject": "Votre relevé de novembre",
    "receivedAt": "2026-12-21T21:38:31.000Z",
    "snippet": "Votre relevé est joint.",
    "attachments": [
      {
        "index": 0,
        "name": "releve-novembre.csv",
        "type": "text/csv",
        "size": 88,
        "statement": {
          "state": "dismissed",
          "importRunId": null,
          "error": null
        }
      }
    ],
    "triage": {
      "stage": null,
      "group": "unsorted",
      "reason": null,
      "category": null
    },
    "status": "open"
  },
  "contact": {
    "id": "650e319e-6bab-4d5f-a3d6-2f2000d661c3",
    "kind": "address",
    "value": "releves@banque-riveline.example",
    "name": null,
    "override": null,
    "role": "bank",
    "notes": null,
    "createdAt": "2026-12-22T03:38:31.381Z",
    "updatedAt": "2026-12-22T03:38:31.381Z"
  },
  "contacts": {
    "items": [
      {
        "id": "650e319e-6bab-4d5f-a3d6-2f2000d661c3",
        "kind": "address",
        "value": "releves@banque-riveline.example",
        "name": null,
        "override": null,
        "role": "bank",
        "notes": null,
        "createdAt": "2026-12-22T03:38:31.381Z",
        "updatedAt": "2026-12-22T03:38:31.381Z"
      }
    ]
  },
  "contactPatched": {
    "id": "650e319e-6bab-4d5f-a3d6-2f2000d661c3",
    "kind": "address",
    "value": "releves@banque-riveline.example",
    "name": null,
    "override": "always-show",
    "role": "bank",
    "notes": null,
    "createdAt": "2026-12-22T03:38:31.381Z",
    "updatedAt": "2026-12-22T03:38:31.385Z"
  },
  "signInWaiting": {
    "id": "1f3d8138-5fd3-4d5e-8426-1e2021c5fa90",
    "state": "waiting",
    "authorizeUrl": "https://login.microsoftonline.com/common/oauth2/v2.0/authorize?client_id=11111111-1111-4111-8111-111111111111&response_type=code&redirect_uri=http%3A%2F%2Flocalhost%3A44371&response_mode=query&scope=https%3A%2F%2Foutlook.office.com%2FIMAP.AccessAsUser.All%20offline_access&state=invented&code_challenge=invented&code_challenge_method=S256&prompt=select_account&login_hint=camille.roux%40outlook.example",
    "expiresAt": "2026-12-22T03:48:31.392Z"
  },
  "signInCancelled": {
    "id": "1f3d8138-5fd3-4d5e-8426-1e2021c5fa90",
    "state": "failed",
    "error": "cancelled"
  },
  "signInDone": {
    "id": "30fcf648-586f-4071-9bae-a3d2818886fb",
    "state": "done",
    "mailboxId": "2a86ae47-c437-4d27-9342-496a1dcb70aa"
  },
  "mailboxes": {
    "items": [
      {
        "id": "56c79c14-36f3-44c9-bace-a8590be2bbe8",
        "provider": "gmail",
        "address": "camille.roux@gmail.example",
        "signInMode": "password",
        "host": "imap.gmail.com",
        "port": 993,
        "security": "tls",
        "backfillDays": 30,
        "status": {
          "state": "up-to-date",
          "lastSyncedAt": "2026-12-22T03:38:31.397Z"
        },
        "createdAt": "2026-12-22T03:38:31.264Z",
        "updatedAt": "2026-12-22T03:38:31.264Z",
        "emailCount": 4,
        "lastEmailAt": "2026-12-22T02:38:31.000Z"
      },
      {
        "id": "2a86ae47-c437-4d27-9342-496a1dcb70aa",
        "provider": "outlook",
        "address": "camille.roux@outlook.example",
        "signInMode": "oauth",
        "host": "outlook.office365.com",
        "port": 993,
        "security": "tls",
        "backfillDays": 30,
        "status": {
          "state": "up-to-date",
          "lastSyncedAt": "2026-12-22T03:38:31.421Z"
        },
        "createdAt": "2026-12-22T03:38:31.407Z",
        "updatedAt": "2026-12-22T03:38:31.407Z",
        "emailCount": 1,
        "lastEmailAt": "2026-12-22T01:38:31.000Z"
      },
      {
        "id": "dd7ea0a5-65d9-404a-bdf7-ecc3b72999df",
        "provider": "fastmail",
        "address": "c.roux@fastmail.example",
        "signInMode": "password",
        "host": "imap.fastmail.com",
        "port": 993,
        "security": "tls",
        "backfillDays": 30,
        "status": {
          "state": "sign-in-needed",
          "lastSyncedAt": "2026-12-22T03:38:31.475Z",
          "error": "wrong-password"
        },
        "createdAt": "2026-12-22T03:38:31.461Z",
        "updatedAt": "2026-12-22T03:38:31.461Z",
        "emailCount": 1,
        "lastEmailAt": "2026-12-22T01:38:31.000Z"
      },
      {
        "id": "7a881b7b-b992-4161-a830-5c16c873d889",
        "provider": "other",
        "address": "camille@atelier-nord.example",
        "signInMode": "password",
        "host": "mail.atelier-nord.example",
        "port": 993,
        "security": "tls",
        "backfillDays": 30,
        "status": {
          "state": "cannot-connect",
          "lastSyncedAt": "2026-12-22T03:38:31.923Z",
          "error": "unreachable",
          "retryAt": "2026-12-22T03:43:31.968Z"
        },
        "createdAt": "2026-12-22T03:38:31.910Z",
        "updatedAt": "2026-12-22T03:38:31.910Z",
        "emailCount": 0,
        "lastEmailAt": null
      }
    ]
  },
  "mailSettingsPatched": {
    "backfillDays": 90,
    "microsoftClientId": "1b2c3d4e-0000-4000-8000-123456789abc"
  },
  "importancePatched": {
    "show": {
      "newsletter": true,
      "promotion": false,
      "automated": true
    }
  },
  "deleted": {
    "mailboxId": "56c79c14-36f3-44c9-bace-a8590be2bbe8",
    "emailsDeleted": 4
  },
  "events": [
    {
      "type": "mailbox.status",
      "mailboxId": "56c79c14-36f3-44c9-bace-a8590be2bbe8",
      "status": {
        "state": "syncing",
        "lastSyncedAt": null,
        "progress": null
      }
    },
    {
      "type": "mail.synced",
      "mailboxId": "56c79c14-36f3-44c9-bace-a8590be2bbe8",
      "newCount": 4
    },
    {
      "type": "mailbox.status",
      "mailboxId": "56c79c14-36f3-44c9-bace-a8590be2bbe8",
      "status": {
        "state": "up-to-date",
        "lastSyncedAt": "2026-12-22T03:38:31.299Z"
      }
    },
    {
      "type": "mail.changed",
      "mailboxIds": [
        "56c79c14-36f3-44c9-bace-a8590be2bbe8"
      ]
    },
    {
      "type": "contacts.changed",
      "contactIds": [
        "650e319e-6bab-4d5f-a3d6-2f2000d661c3"
      ]
    },
    {
      "type": "mailbox.status",
      "mailboxId": "dd7ea0a5-65d9-404a-bdf7-ecc3b72999df",
      "status": {
        "state": "cannot-connect",
        "lastSyncedAt": "2026-12-22T03:38:31.475Z",
        "error": "unreachable",
        "retryAt": "2026-12-22T03:43:31.517Z"
      }
    },
    {
      "type": "mailbox.status",
      "mailboxId": "dd7ea0a5-65d9-404a-bdf7-ecc3b72999df",
      "status": {
        "state": "sign-in-needed",
        "lastSyncedAt": "2026-12-22T03:38:31.475Z",
        "error": "wrong-password"
      }
    },
    {
      "type": "mailbox.status",
      "mailboxId": "56c79c14-36f3-44c9-bace-a8590be2bbe8",
      "status": null
    }
  ]
}
