// Answers recorded from a real core on Linux (temporary data and import folders, no network) for the
// import flow's tests: an invented semicolon CSV (releve-novembre.csv) that needs a profile, then a
// currency, then imports; a text file that is not a statement; and two files waiting in the import
// folder (an unknown CSV layout, a QIF whose dates read both ways). All data is invented.
export const importRecorded = {
  "needsProfile": {
    "status": "needs-profile",
    "run": {
      "id": "5d6c7693-b603-40e1-9da7-cc6c2a4af8b3",
      "source": "upload",
      "filename": "releve-novembre.csv",
      "fileHash": "3e8b1b09f4d7daa2bb0021ba5197a02f278d81505a68cea12d218c7a4cb92243",
      "format": "csv",
      "bankProfileId": null,
      "status": "needs-profile",
      "newCount": 0,
      "knownCount": 0,
      "conflictCount": 0,
      "warnings": [],
      "error": null,
      "accountIds": [],
      "startedAt": "2026-12-11T18:55:12.558Z",
      "finishedAt": "2026-12-11T18:55:12.558Z"
    },
    "inference": {
      "status": "needs-confirmation",
      "confidence": 0.2,
      "profile": {
        "version": 1,
        "delimiter": ";",
        "encoding": "windows-1252",
        "hasHeader": true,
        "dateFormat": "DD/MM/YYYY",
        "decimalSeparator": ",",
        "columns": {
          "date": "Date opération",
          "description": [
            "Libellé"
          ],
          "id": "Référence"
        },
        "amount": {
          "kind": "debit-credit",
          "debit": "Débit",
          "credit": "Crédit"
        }
      },
      "fields": [
        {
          "field": "delimiter",
          "confidence": 0.95,
          "reason": "consistent-columns"
        },
        {
          "field": "encoding",
          "confidence": 1,
          "reason": "not-utf-8"
        },
        {
          "field": "header",
          "confidence": 0.95,
          "reason": "header-vocabulary",
          "detail": "line 1"
        },
        {
          "field": "date",
          "confidence": 0.95,
          "reason": "header-operation-date",
          "detail": "Date opération"
        },
        {
          "field": "dateFormat",
          "confidence": 0.3,
          "reason": "date-order-ambiguous",
          "detail": "11 dates valid both ways"
        },
        {
          "field": "description",
          "confidence": 0.9,
          "reason": "header-vocabulary",
          "detail": "Libellé"
        },
        {
          "field": "amount",
          "confidence": 0.95,
          "reason": "header-debit-credit",
          "detail": "Débit / Crédit"
        },
        {
          "field": "sign",
          "confidence": 1,
          "reason": "separate-columns"
        },
        {
          "field": "decimalSeparator",
          "confidence": 0.95,
          "reason": "decimal-from-data"
        },
        {
          "field": "balance",
          "confidence": 1,
          "reason": "not-found"
        },
        {
          "field": "id",
          "confidence": 0.9,
          "reason": "header-vocabulary"
        },
        {
          "field": "currency",
          "confidence": 0.2,
          "reason": "unknown"
        },
        {
          "field": "account",
          "confidence": 1,
          "reason": "not-found"
        }
      ],
      "preview": {
        "header": [
          "Date opération",
          "Libellé",
          "Débit",
          "Crédit",
          "Référence"
        ],
        "headerLine": 1,
        "headerSignature": "date operation|libelle|debit|credit|reference",
        "rows": [
          {
            "line": 2,
            "cells": [
              "02/11/2026",
              "PRLV SEPA STREAMFLIX EU",
              "13,49",
              "",
              "NX88201"
            ],
            "date": "2026-11-02",
            "amountMinor": -1349,
            "description": "PRLV SEPA STREAMFLIX EU"
          },
          {
            "line": 3,
            "cells": [
              "03/11/2026",
              "CB MONOPRIX 0311 PARIS",
              "52,10",
              "",
              "CB0311A"
            ],
            "date": "2026-11-03",
            "amountMinor": -5210,
            "description": "CB MONOPRIX 0311 PARIS"
          },
          {
            "line": 4,
            "cells": [
              "04/11/2026",
              "VIR ATELIER NORD SALAIRE",
              "",
              "2 640,00",
              "VR55120"
            ],
            "date": "2026-11-04",
            "amountMinor": 264000,
            "description": "VIR ATELIER NORD SALAIRE"
          },
          {
            "line": 5,
            "cells": [
              "05/11/2026",
              "PRLV SEPA AEGIS ASSURANCE",
              "46,20",
              "",
              "AG10771"
            ],
            "date": "2026-11-05",
            "amountMinor": -4620,
            "description": "PRLV SEPA AEGIS ASSURANCE"
          },
          {
            "line": 6,
            "cells": [
              "05/11/2026",
              "CB BOULANGERIE DU PARC",
              "6,80",
              "",
              "CB0511B"
            ],
            "date": "2026-11-05",
            "amountMinor": -680,
            "description": "CB BOULANGERIE DU PARC"
          },
          {
            "line": 7,
            "cells": [
              "06/11/2026",
              "LOYER NOVEMBRE SCI FICTIVE",
              "890,00",
              "",
              "LY11061"
            ],
            "date": "2026-11-06",
            "amountMinor": -89000,
            "description": "LOYER NOVEMBRE SCI FICTIVE"
          },
          {
            "line": 8,
            "cells": [
              "07/11/2026",
              "CB PHARMACIE CENTRALE",
              "18,35",
              "",
              "CB0711C"
            ],
            "date": "2026-11-07",
            "amountMinor": -1835,
            "description": "CB PHARMACIE CENTRALE"
          },
          {
            "line": 9,
            "cells": [
              "08/11/2026",
              "RETRAIT DAB 0811",
              "60,00",
              "",
              "DA08111"
            ],
            "date": "2026-11-08",
            "amountMinor": -6000,
            "description": "RETRAIT DAB 0811"
          },
          {
            "line": 10,
            "cells": [
              "09/11/2026",
              "CB CARREFOUR CITY",
              "34,72",
              "",
              "CB0911D"
            ],
            "date": "2026-11-09",
            "amountMinor": -3472,
            "description": "CB CARREFOUR CITY"
          },
          {
            "line": 11,
            "cells": [
              "10/11/2026",
              "PRLV EDF FICTIF",
              "71,00",
              "",
              "ED10112"
            ],
            "date": "2026-11-10",
            "amountMinor": -7100,
            "description": "PRLV EDF FICTIF"
          }
        ],
        "currency": null,
        "readableRows": 12,
        "skippedRows": 0,
        "inMinor": 266500,
        "outMinor": -121466
      }
    },
    "suggestions": []
  },
  "needsCurrency": {
    "status": "needs-input",
    "needs": [
      "currency"
    ],
    "format": "csv",
    "accountCandidates": [],
    "dates": null,
    "bankProfileId": null
  },
  "imported": {
    "status": "imported",
    "run": {
      "id": "7e22c6b5-660c-4b7b-8cb9-f902f49452ed",
      "source": "upload",
      "filename": "releve-novembre.csv",
      "fileHash": "3e8b1b09f4d7daa2bb0021ba5197a02f278d81505a68cea12d218c7a4cb92243",
      "format": "csv",
      "bankProfileId": "7b5203da-8435-49c7-bca2-f5b29087bd19",
      "status": "succeeded",
      "newCount": 12,
      "knownCount": 0,
      "conflictCount": 0,
      "warnings": [],
      "error": null,
      "accountIds": [
        "17c98e3c-3530-4412-9c11-6de38d26c89e"
      ],
      "startedAt": "2026-12-11T18:55:12.584Z",
      "finishedAt": "2026-12-11T18:55:12.584Z"
    },
    "accounts": [
      {
        "accountId": "17c98e3c-3530-4412-9c11-6de38d26c89e",
        "created": true,
        "currency": "EUR",
        "newCount": 12,
        "knownCount": 0,
        "conflictCount": 0,
        "anchorsAdded": 0,
        "firstDate": "2026-11-02",
        "lastDate": "2026-11-12"
      }
    ],
    "conflicts": [],
    "warnings": [],
    "bankProfileId": "7b5203da-8435-49c7-bca2-f5b29087bd19"
  },
  "failed": {
    "status": "failed",
    "run": {
      "id": "85fceae0-e73f-44b2-a0b5-e7288dcb2940",
      "source": "upload",
      "filename": "notes.txt",
      "fileHash": "ce5f5fe75171d39ebbee7b3c14737e69514d02aaaf3e30286ddaf8075e85b84b",
      "format": "csv",
      "bankProfileId": null,
      "status": "failed",
      "newCount": 0,
      "knownCount": 0,
      "conflictCount": 0,
      "warnings": [],
      "error": {
        "code": "csv-no-data"
      },
      "accountIds": [],
      "startedAt": "2026-12-11T18:55:12.615Z",
      "finishedAt": "2026-12-11T18:55:12.615Z"
    },
    "error": {
      "code": "csv-no-data"
    }
  },
  "watch": {
    "state": "watching",
    "folders": [
      {
        "role": "import",
        "path": "/tmp/aide-test/rec/import",
        "state": "watching",
        "error": null,
        "ignored": 0
      }
    ],
    "waiting": [
      {
        "id": "827a30a9-869a-4842-96de-48f6f96971f1",
        "role": "import",
        "name": "export-2026-12-09.csv",
        "size": 211,
        "since": "2026-12-11T18:55:14.761Z",
        "result": {
          "status": "needs-profile",
          "run": {
            "id": "2b372770-10a4-4da6-893b-e42dcff555a2",
            "source": "watched-folder",
            "filename": "export-2026-12-09.csv",
            "fileHash": "4218108b46596f0a9e00a7c5b9774dc13e99f8b64b8f3bddcf260d13d1c6a9d9",
            "format": "csv",
            "bankProfileId": null,
            "status": "needs-profile",
            "newCount": 0,
            "knownCount": 0,
            "conflictCount": 0,
            "warnings": [],
            "error": null,
            "accountIds": [],
            "startedAt": "2026-12-11T18:55:14.758Z",
            "finishedAt": "2026-12-11T18:55:14.758Z"
          },
          "inference": {
            "status": "needs-confirmation",
            "confidence": 0.2,
            "profile": {
              "version": 1,
              "delimiter": ",",
              "hasHeader": true,
              "dateFormat": "YYYY-MM-DD",
              "decimalSeparator": ".",
              "columns": {
                "date": "Posted",
                "description": [
                  "Payee"
                ]
              },
              "amount": {
                "kind": "debit-credit",
                "debit": "Withdrawal",
                "credit": "Deposit"
              }
            },
            "fields": [
              {
                "field": "delimiter",
                "confidence": 0.95,
                "reason": "consistent-columns"
              },
              {
                "field": "encoding",
                "confidence": 1,
                "reason": "ascii-only"
              },
              {
                "field": "header",
                "confidence": 0.95,
                "reason": "header-vocabulary",
                "detail": "line 1"
              },
              {
                "field": "date",
                "confidence": 0.6,
                "reason": "data-dates"
              },
              {
                "field": "dateFormat",
                "confidence": 0.95,
                "reason": "date-shape-unambiguous"
              },
              {
                "field": "description",
                "confidence": 0.9,
                "reason": "header-vocabulary",
                "detail": "Payee"
              },
              {
                "field": "amount",
                "confidence": 0.95,
                "reason": "header-debit-credit",
                "detail": "Withdrawal / Deposit"
              },
              {
                "field": "sign",
                "confidence": 1,
                "reason": "separate-columns"
              },
              {
                "field": "decimalSeparator",
                "confidence": 0.95,
                "reason": "decimal-from-data"
              },
              {
                "field": "balance",
                "confidence": 1,
                "reason": "not-found"
              },
              {
                "field": "id",
                "confidence": 1,
                "reason": "not-found"
              },
              {
                "field": "currency",
                "confidence": 0.2,
                "reason": "unknown"
              },
              {
                "field": "account",
                "confidence": 1,
                "reason": "not-found"
              }
            ],
            "preview": {
              "header": [
                "Posted",
                "Payee",
                "Withdrawal",
                "Deposit",
                "Running total"
              ],
              "headerLine": 1,
              "headerSignature": "posted|payee|withdrawal|deposit|running total",
              "rows": [
                {
                  "line": 2,
                  "cells": [
                    "2026-12-01",
                    "COFFEE CORNER",
                    "4.50",
                    "",
                    "1204.10"
                  ],
                  "date": "2026-12-01",
                  "amountMinor": -450,
                  "description": "COFFEE CORNER"
                },
                {
                  "line": 3,
                  "cells": [
                    "2026-12-02",
                    "PAYROLL EXAMPLE CO",
                    "",
                    "1850.00",
                    "3054.10"
                  ],
                  "date": "2026-12-02",
                  "amountMinor": 185000,
                  "description": "PAYROLL EXAMPLE CO"
                },
                {
                  "line": 4,
                  "cells": [
                    "2026-12-03",
                    "GROCER FICTIF",
                    "62.18",
                    "",
                    "2991.92"
                  ],
                  "date": "2026-12-03",
                  "amountMinor": -6218,
                  "description": "GROCER FICTIF"
                },
                {
                  "line": 5,
                  "cells": [
                    "2026-12-05",
                    "TRANSIT PASS",
                    "98.00",
                    "",
                    "2893.92"
                  ],
                  "date": "2026-12-05",
                  "amountMinor": -9800,
                  "description": "TRANSIT PASS"
                }
              ],
              "currency": null,
              "readableRows": 4,
              "skippedRows": 0,
              "inMinor": 185000,
              "outMinor": -16468
            }
          },
          "suggestions": []
        }
      },
      {
        "id": "c662e671-b277-44ac-83ab-546e95f14db9",
        "role": "import",
        "name": "visa-fictive.qif",
        "size": 121,
        "since": "2026-12-11T18:55:14.764Z",
        "result": {
          "status": "needs-input",
          "needs": [
            "currency",
            "date-order"
          ],
          "format": "qif",
          "accountCandidates": [],
          "dates": null,
          "bankProfileId": null
        }
      }
    ]
  }
}
