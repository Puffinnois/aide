// Answers recorded from a core run on Linux with a temporary data directory, after importing the
// stage 1 French and Canadian acceptance fixtures (invented data) plus ca-tangerine.csv as a new
// account without a balance. The "norate" answers come from a second core whose exchange-rate
// fetch failed. Recorded on 2026-12-11 with the task 4 scratch scripts; lists are trimmed.
export const accounts = {
  "items": [
    {
      "id": "8f1ade5f-ab7e-4e92-9b39-acda3dad7cca",
      "name": "BPCE (Banque Populaire, Caisse d'Épargne)",
      "nameIsDefault": true,
      "institution": "BPCE (Banque Populaire, Caisse d'Épargne)",
      "type": "checking",
      "currency": "EUR",
      "externalId": "04012345678",
      "bankProfileId": "fr/banque-populaire-caisse-epargne",
      "createdAt": "2026-12-11T18:11:45.804Z",
      "updatedAt": "2026-12-11T18:11:45.893Z",
      "balance": {
        "date": "2026-12-11",
        "amountMinor": 81658,
        "anchorDate": "2026-12-10",
        "anchorSource": "statement"
      },
      "firstTransactionDate": "2026-07-02",
      "lastTransactionDate": "2026-12-10",
      "lastDataDate": "2026-12-10",
      "transactionCount": 229,
      "numberEnding": "5678"
    },
    {
      "id": "861dd66d-0c92-4971-97a9-0e9b58e331df",
      "name": "Banque Fictive du Canada …7777",
      "nameIsDefault": true,
      "institution": "Banque Fictive du Canada",
      "type": "credit-card",
      "currency": "CAD",
      "externalId": "4510999988887777",
      "bankProfileId": null,
      "createdAt": "2026-12-11T18:11:45.943Z",
      "updatedAt": "2026-12-11T18:11:45.943Z",
      "balance": {
        "date": "2026-12-11",
        "amountMinor": -58253,
        "anchorDate": "2026-12-08",
        "anchorSource": "statement"
      },
      "firstTransactionDate": "2026-07-03",
      "lastTransactionDate": "2026-12-04",
      "lastDataDate": "2026-12-08",
      "transactionCount": 77,
      "numberEnding": "7777"
    },
    {
      "id": "b0341994-b51d-42ac-b2e4-947b3377e096",
      "name": "RBC Royal Bank …4567",
      "nameIsDefault": true,
      "institution": "RBC Royal Bank",
      "type": "checking",
      "currency": "CAD",
      "externalId": "09999-1234567",
      "bankProfileId": "ca/rbc",
      "createdAt": "2026-12-11T18:11:45.931Z",
      "updatedAt": "2026-12-11T18:11:45.931Z",
      "balance": {
        "date": "2026-12-11",
        "amountMinor": 930070,
        "anchorDate": "2026-12-10",
        "anchorSource": "statement"
      },
      "firstTransactionDate": "2026-07-01",
      "lastTransactionDate": "2026-12-10",
      "lastDataDate": "2026-12-10",
      "transactionCount": 129,
      "numberEnding": "4567"
    },
    {
      "id": "8ba87825-fdf7-4262-8bc7-f2a8c43a1a2c",
      "name": "Savings",
      "nameIsDefault": false,
      "institution": "Tangerine",
      "type": "checking",
      "currency": "CAD",
      "externalId": null,
      "bankProfileId": "ca/tangerine",
      "createdAt": "2026-12-11T18:11:46.039Z",
      "updatedAt": "2026-12-11T18:11:46.039Z",
      "balance": null,
      "firstTransactionDate": "2026-11-01",
      "lastTransactionDate": "2026-11-20",
      "lastDataDate": "2026-11-20",
      "transactionCount": 4,
      "numberEnding": null
    }
  ],
  "total": {
    "currency": "EUR",
    "rates": {
      "source": "ecb",
      "date": "2026-12-11",
      "base": "EUR",
      "rates": {
        "CAD": "1.5524"
      }
    },
    "amountMinor": 643251,
    "accounts": [
      {
        "accountId": "8f1ade5f-ab7e-4e92-9b39-acda3dad7cca",
        "currency": "EUR",
        "balanceMinor": 81658,
        "amountMinor": 81658,
        "converted": false
      },
      {
        "accountId": "861dd66d-0c92-4971-97a9-0e9b58e331df",
        "currency": "CAD",
        "balanceMinor": -58253,
        "amountMinor": -37524,
        "converted": true
      },
      {
        "accountId": "b0341994-b51d-42ac-b2e4-947b3377e096",
        "currency": "CAD",
        "balanceMinor": 930070,
        "amountMinor": 599117,
        "converted": true
      }
    ],
    "leftOut": [
      {
        "accountId": "8ba87825-fdf7-4262-8bc7-f2a8c43a1a2c",
        "currency": "CAD",
        "reason": "no-balance"
      }
    ]
  }
} as const

export const forecastMain = {
  "accountId": "8f1ade5f-ab7e-4e92-9b39-acda3dad7cca",
  "today": "2026-12-11",
  "forecast": {
    "accountId": "8f1ade5f-ab7e-4e92-9b39-acda3dad7cca",
    "currency": "EUR",
    "today": "2026-12-11",
    "points": [
      {
        "date": "2026-11-11",
        "balanceMinor": 178897,
        "projected": false,
        "events": [
          {
            "label": "Boulangerie FIC",
            "amountMinor": -665,
            "merchantId": "fcbbbac6-cf3b-4b1c-8225-2bb54956da70"
          }
        ]
      },
      {
        "date": "2026-11-12",
        "balanceMinor": 175172,
        "projected": false,
        "events": [
          {
            "label": "Boulangerie FIC",
            "amountMinor": -235,
            "merchantId": "fcbbbac6-cf3b-4b1c-8225-2bb54956da70"
          },
          {
            "label": "Librairie Ficti",
            "amountMinor": -3490,
            "merchantId": "4879fac6-e600-4e9c-a08e-2db6f9d1995f"
          }
        ]
      },
      {
        "date": "2026-11-13",
        "balanceMinor": 170882,
        "projected": false,
        "events": [
          {
            "label": "Boulangerie FIC",
            "amountMinor": -800,
            "merchantId": "fcbbbac6-cf3b-4b1c-8225-2bb54956da70"
          },
          {
            "label": "Librairie Ficti",
            "amountMinor": -3490,
            "merchantId": "4879fac6-e600-4e9c-a08e-2db6f9d1995f"
          }
        ]
      },
      {
        "date": "2026-11-14",
        "balanceMinor": 166882,
        "projected": false,
        "events": [
          {
            "label": "Cash withdrawal",
            "amountMinor": -4000,
            "merchantId": "5aab9cbf-ba2a-4587-9b29-0f5b34605b75"
          }
        ]
      },
      {
        "date": "2026-11-15",
        "balanceMinor": 163633,
        "projected": false,
        "events": [
          {
            "label": "Streamflix Fictif",
            "amountMinor": -1599,
            "merchantId": "c868910c-21d2-4391-8183-be0bf72b4bae"
          },
          {
            "label": "Pizzeria Fictiv",
            "amountMinor": -1650,
            "merchantId": "e647d23c-5b81-4534-82c9-080025ef09b4"
          }
        ]
      },
      {
        "date": "2026-11-16",
        "balanceMinor": 163093,
        "projected": false,
        "events": [
          {
            "label": "Parking Fictif",
            "amountMinor": -540,
            "merchantId": "de80749a-ebca-47a5-bad5-3dfec2712f43"
          }
        ]
      },
      {
        "date": "2026-11-17",
        "balanceMinor": 152382,
        "projected": false,
        "events": [
          {
            "label": "Epicerie Fictiv",
            "amountMinor": -1901,
            "merchantId": "5ee155de-2f5b-4d93-bb93-cea27abdd70b"
          },
          {
            "label": "Electricite Fictive",
            "amountMinor": -8810,
            "merchantId": "cf623cd3-5fee-4099-aaaf-94ea2dcec9bb"
          }
        ]
      },
      {
        "date": "2026-11-18",
        "balanceMinor": 150767,
        "projected": false,
        "events": [
          {
            "label": "Pharmacie Ficti",
            "amountMinor": -1615,
            "merchantId": "f0dde6d8-a7fa-4130-8cb4-1b40aefb8c3e"
          }
        ]
      },
      {
        "date": "2026-11-19",
        "balanceMinor": 150767,
        "projected": false,
        "events": []
      },
      {
        "date": "2026-11-20",
        "balanceMinor": 149741,
        "projected": false,
        "events": [
          {
            "label": "Boulangerie FIC",
            "amountMinor": -330,
            "merchantId": "fcbbbac6-cf3b-4b1c-8225-2bb54956da70"
          },
          {
            "label": "Epicerie Fictiv",
            "amountMinor": -696,
            "merchantId": "5ee155de-2f5b-4d93-bb93-cea27abdd70b"
          }
        ]
      },
      {
        "date": "2026-11-21",
        "balanceMinor": 141503,
        "projected": false,
        "events": [
          {
            "label": "Boulangerie FIC",
            "amountMinor": -130,
            "merchantId": "fcbbbac6-cf3b-4b1c-8225-2bb54956da70"
          },
          {
            "label": "Supermarche FIC",
            "amountMinor": -2869,
            "merchantId": "ea3ff5a6-200a-4c9d-bde3-be89273f49ef"
          },
          {
            "label": "Telecom Fictif",
            "amountMinor": -1999,
            "merchantId": "f2742723-f214-481e-9bb4-d3106b3e9c85"
          },
          {
            "label": "Brasserie Ficti",
            "amountMinor": -3240,
            "merchantId": "59f6deeb-b670-4b53-8ad1-9283ba0153cd"
          }
        ]
      },
      {
        "date": "2026-11-22",
        "balanceMinor": 138335,
        "projected": false,
        "events": [
          {
            "label": "Parking Fictif",
            "amountMinor": -820,
            "merchantId": "de80749a-ebca-47a5-bad5-3dfec2712f43"
          },
          {
            "label": "Epicerie Fictiv",
            "amountMinor": -2348,
            "merchantId": "5ee155de-2f5b-4d93-bb93-cea27abdd70b"
          }
        ]
      },
      {
        "date": "2026-11-23",
        "balanceMinor": 138335,
        "projected": false,
        "events": []
      },
      {
        "date": "2026-11-24",
        "balanceMinor": 772,
        "projected": false,
        "events": [
          {
            "label": "Supermarche FIC",
            "amountMinor": -8563,
            "merchantId": "ea3ff5a6-200a-4c9d-bde3-be89273f49ef"
          },
          {
            "label": "Electromenager",
            "amountMinor": -129000,
            "merchantId": "f0e0365a-0e4b-4ea7-8fb5-5aa569fbe15e"
          }
        ]
      },
      {
        "date": "2026-11-25",
        "balanceMinor": -2623,
        "projected": false,
        "events": [
          {
            "label": "Boulangerie FIC",
            "amountMinor": -485,
            "merchantId": "fcbbbac6-cf3b-4b1c-8225-2bb54956da70"
          },
          {
            "label": "Brasserie Ficti",
            "amountMinor": -2910,
            "merchantId": "59f6deeb-b670-4b53-8ad1-9283ba0153cd"
          }
        ]
      },
      {
        "date": "2026-11-26",
        "balanceMinor": -6773,
        "projected": false,
        "events": [
          {
            "label": "Brasserie Ficti",
            "amountMinor": -4010,
            "merchantId": "59f6deeb-b670-4b53-8ad1-9283ba0153cd"
          },
          {
            "label": "Boulangerie FIC",
            "amountMinor": -140,
            "merchantId": "fcbbbac6-cf3b-4b1c-8225-2bb54956da70"
          }
        ]
      },
      {
        "date": "2026-11-27",
        "balanceMinor": 205942,
        "projected": false,
        "events": [
          {
            "label": "Epicerie Fictiv",
            "amountMinor": -2285,
            "merchantId": "5ee155de-2f5b-4d93-bb93-cea27abdd70b"
          },
          {
            "label": "Societe Fictive",
            "amountMinor": 215000,
            "merchantId": "3b9392ea-7d4c-4cfb-bf1d-256995ef3df9"
          }
        ]
      },
      {
        "date": "2026-11-28",
        "balanceMinor": 205472,
        "projected": false,
        "events": [
          {
            "label": "Boulangerie FIC",
            "amountMinor": -470,
            "merchantId": "fcbbbac6-cf3b-4b1c-8225-2bb54956da70"
          }
        ]
      },
      {
        "date": "2026-11-29",
        "balanceMinor": 204827,
        "projected": false,
        "events": [
          {
            "label": "Boulangerie FIC",
            "amountMinor": -645,
            "merchantId": "fcbbbac6-cf3b-4b1c-8225-2bb54956da70"
          }
        ]
      },
      {
        "date": "2026-11-30",
        "balanceMinor": 201835,
        "projected": false,
        "events": [
          {
            "label": "Supermarche FIC",
            "amountMinor": -2992,
            "merchantId": "ea3ff5a6-200a-4c9d-bde3-be89273f49ef"
          }
        ]
      },
      {
        "date": "2026-12-01",
        "balanceMinor": 199585,
        "projected": false,
        "events": [
          {
            "label": "Parking Fictif",
            "amountMinor": -210,
            "merchantId": "de80749a-ebca-47a5-bad5-3dfec2712f43"
          },
          {
            "label": "Brasserie Ficti",
            "amountMinor": -2040,
            "merchantId": "59f6deeb-b670-4b53-8ad1-9283ba0153cd"
          }
        ]
      },
      {
        "date": "2026-12-02",
        "balanceMinor": 191902,
        "projected": false,
        "events": [
          {
            "label": "Boulangerie FIC",
            "amountMinor": -350,
            "merchantId": "fcbbbac6-cf3b-4b1c-8225-2bb54956da70"
          },
          {
            "label": "Supermarche FIC",
            "amountMinor": -7333,
            "merchantId": "ea3ff5a6-200a-4c9d-bde3-be89273f49ef"
          }
        ]
      },
      {
        "date": "2026-12-03",
        "balanceMinor": 106902,
        "projected": false,
        "events": [
          {
            "label": "SCI Tilleuls Fictifs",
            "amountMinor": -85000,
            "merchantId": "b0f250ae-6089-48e7-b7a7-61bef86b7137"
          }
        ]
      },
      {
        "date": "2026-12-04",
        "balanceMinor": 106902,
        "projected": false,
        "events": []
      },
      {
        "date": "2026-12-05",
        "balanceMinor": 97262,
        "projected": false,
        "events": [
          {
            "label": "Cash withdrawal",
            "amountMinor": -6000,
            "merchantId": "5aab9cbf-ba2a-4587-9b29-0f5b34605b75"
          },
          {
            "label": "Boulangerie FIC",
            "amountMinor": -890,
            "merchantId": "fcbbbac6-cf3b-4b1c-8225-2bb54956da70"
          },
          {
            "label": "Pizzeria Fictiv",
            "amountMinor": -2750,
            "merchantId": "e647d23c-5b81-4534-82c9-080025ef09b4"
          }
        ]
      },
      {
        "date": "2026-12-06",
        "balanceMinor": 87738,
        "projected": false,
        "events": [
          {
            "label": "Taxi Fictif",
            "amountMinor": -1410,
            "merchantId": "1a163c70-8d4e-4968-a6b0-7b7e781eac2b"
          },
          {
            "label": "Supermarche FIC",
            "amountMinor": -8114,
            "merchantId": "ea3ff5a6-200a-4c9d-bde3-be89273f49ef"
          }
        ]
      },
      {
        "date": "2026-12-07",
        "balanceMinor": 87738,
        "projected": false,
        "events": []
      },
      {
        "date": "2026-12-08",
        "balanceMinor": 87573,
        "projected": false,
        "events": [
          {
            "label": "Boulangerie FIC",
            "amountMinor": -165,
            "merchantId": "fcbbbac6-cf3b-4b1c-8225-2bb54956da70"
          }
        ]
      },
      {
        "date": "2026-12-09",
        "balanceMinor": 86923,
        "projected": false,
        "events": [
          {
            "label": "Boulangerie FIC",
            "amountMinor": -650,
            "merchantId": "fcbbbac6-cf3b-4b1c-8225-2bb54956da70"
          }
        ]
      },
      {
        "date": "2026-12-10",
        "balanceMinor": 81658,
        "projected": false,
        "events": [
          {
            "label": "Mutuelle Fictive",
            "amountMinor": -4850,
            "merchantId": "bdb13b39-2e6d-4a75-bdcf-7b9bfe392794"
          },
          {
            "label": "Boulangerie FIC",
            "amountMinor": -415,
            "merchantId": "fcbbbac6-cf3b-4b1c-8225-2bb54956da70"
          }
        ]
      },
      {
        "date": "2026-12-11",
        "balanceMinor": 81658,
        "projected": false,
        "events": []
      },
      {
        "date": "2026-12-12",
        "balanceMinor": 78855,
        "projected": true,
        "events": []
      },
      {
        "date": "2026-12-13",
        "balanceMinor": 76052,
        "projected": true,
        "events": []
      },
      {
        "date": "2026-12-14",
        "balanceMinor": 73250,
        "projected": true,
        "events": []
      },
      {
        "date": "2026-12-15",
        "balanceMinor": 68848,
        "projected": true,
        "events": [
          {
            "label": "Streamflix Fictif",
            "amountMinor": -1599,
            "merchantId": "c868910c-21d2-4391-8183-be0bf72b4bae",
            "recurringId": "2ed6f324-c880-43db-aa6a-e4f0e3b1ccd9"
          }
        ]
      },
      {
        "date": "2026-12-16",
        "balanceMinor": 66045,
        "projected": true,
        "events": []
      },
      {
        "date": "2026-12-17",
        "balanceMinor": 56822,
        "projected": true,
        "events": [
          {
            "label": "Electricite Fictive",
            "amountMinor": -6420,
            "merchantId": "cf623cd3-5fee-4099-aaaf-94ea2dcec9bb",
            "recurringId": "c6005c4e-312f-4e9e-8e78-9cb70b37b835"
          }
        ]
      },
      {
        "date": "2026-12-18",
        "balanceMinor": 54019,
        "projected": true,
        "events": []
      },
      {
        "date": "2026-12-19",
        "balanceMinor": 51217,
        "projected": true,
        "events": []
      },
      {
        "date": "2026-12-20",
        "balanceMinor": 48414,
        "projected": true,
        "events": []
      },
      {
        "date": "2026-12-21",
        "balanceMinor": 43612,
        "projected": true,
        "events": [
          {
            "label": "Telecom Fictif",
            "amountMinor": -1999,
            "merchantId": "f2742723-f214-481e-9bb4-d3106b3e9c85",
            "recurringId": "b596f6d1-3f27-4b19-9580-4ef0be20e69b"
          }
        ]
      },
      {
        "date": "2026-12-22",
        "balanceMinor": 40809,
        "projected": true,
        "events": []
      },
      {
        "date": "2026-12-23",
        "balanceMinor": 38006,
        "projected": true,
        "events": []
      },
      {
        "date": "2026-12-24",
        "balanceMinor": 35203,
        "projected": true,
        "events": []
      },
      {
        "date": "2026-12-25",
        "balanceMinor": 32401,
        "projected": true,
        "events": []
      },
      {
        "date": "2026-12-26",
        "balanceMinor": 29598,
        "projected": true,
        "events": []
      },
      {
        "date": "2026-12-27",
        "balanceMinor": 26795,
        "projected": true,
        "events": []
      },
      {
        "date": "2026-12-28",
        "balanceMinor": 238992,
        "projected": true,
        "events": [
          {
            "label": "Societe Fictive",
            "amountMinor": 215000,
            "merchantId": "3b9392ea-7d4c-4cfb-bf1d-256995ef3df9",
            "recurringId": "8d20cf7e-e35a-4813-a1a2-d88fcd484f7b"
          }
        ]
      },
      {
        "date": "2026-12-29",
        "balanceMinor": 236189,
        "projected": true,
        "events": []
      },
      {
        "date": "2026-12-30",
        "balanceMinor": 233387,
        "projected": true,
        "events": []
      },
      {
        "date": "2026-12-31",
        "balanceMinor": 230584,
        "projected": true,
        "events": []
      },
      {
        "date": "2027-01-01",
        "balanceMinor": 227781,
        "projected": true,
        "events": []
      },
      {
        "date": "2027-01-02",
        "balanceMinor": 224978,
        "projected": true,
        "events": []
      },
      {
        "date": "2027-01-03",
        "balanceMinor": 137175,
        "projected": true,
        "events": [
          {
            "label": "SCI Tilleuls Fictifs",
            "amountMinor": -85000,
            "merchantId": "b0f250ae-6089-48e7-b7a7-61bef86b7137",
            "recurringId": "262b522a-310b-434b-9416-ef5d8f1ada6a"
          }
        ]
      },
      {
        "date": "2027-01-04",
        "balanceMinor": 134373,
        "projected": true,
        "events": []
      },
      {
        "date": "2027-01-05",
        "balanceMinor": 126720,
        "projected": true,
        "events": [
          {
            "label": "Mutuelle Fictive",
            "amountMinor": -4850,
            "merchantId": "bdb13b39-2e6d-4a75-bdcf-7b9bfe392794",
            "recurringId": "1706c66d-799b-4475-8ec9-3cc7cb7787d0"
          }
        ]
      },
      {
        "date": "2027-01-06",
        "balanceMinor": 123917,
        "projected": true,
        "events": []
      },
      {
        "date": "2027-01-07",
        "balanceMinor": 121114,
        "projected": true,
        "events": []
      },
      {
        "date": "2027-01-08",
        "balanceMinor": 118311,
        "projected": true,
        "events": []
      },
      {
        "date": "2027-01-09",
        "balanceMinor": 115508,
        "projected": true,
        "events": []
      },
      {
        "date": "2027-01-10",
        "balanceMinor": 112706,
        "projected": true,
        "events": []
      }
    ],
    "lowest": {
      "date": "2026-12-27",
      "balanceMinor": 26795,
      "projected": true,
      "events": []
    }
  },
  "notes": []
} as const

export const forecastCard = {
  "accountId": "861dd66d-0c92-4971-97a9-0e9b58e331df",
  "today": "2026-12-11",
  "forecast": null,
  "notes": [
    {
      "code": "credit-card"
    }
  ]
} as const

export const forecastNoBalance = {
  "accountId": "8ba87825-fdf7-4262-8bc7-f2a8c43a1a2c",
  "today": "2026-12-11",
  "forecast": null,
  "notes": [
    {
      "code": "short-history"
    },
    {
      "code": "no-balance"
    },
    {
      "code": "unfamiliar-skipped"
    }
  ]
} as const

export const estimate = {
  "currency": "EUR",
  "rates": {
    "source": "ecb",
    "date": "2026-12-11",
    "base": "EUR",
    "rates": {
      "CAD": "1.5524"
    }
  },
  "today": "2026-12-11",
  "incomeMinor": 472129,
  "spendMinor": 418447,
  "committedMinor": 225015,
  "committedCount": 10,
  "dayToDayMinor": 193432,
  "averageDays": 90,
  "lines": [
    {
      "category": "rent",
      "monthlyMinor": 235372,
      "fixedMinor": 191287
    },
    {
      "category": "groceries",
      "monthlyMinor": 90024,
      "fixedMinor": 0
    },
    {
      "category": "dining",
      "monthlyMinor": 27849,
      "fixedMinor": 0
    },
    {
      "category": "utilities",
      "monthlyMinor": 18945,
      "fixedMinor": 18945
    },
    {
      "category": "cash",
      "monthlyMinor": 14688,
      "fixedMinor": 0
    },
    {
      "category": "insurance",
      "monthlyMinor": 12090,
      "fixedMinor": 12090
    },
    {
      "category": "transport",
      "monthlyMinor": 8800,
      "fixedMinor": 0
    },
    {
      "category": "shopping",
      "monthlyMinor": 4524,
      "fixedMinor": 0
    },
    {
      "category": "other",
      "monthlyMinor": 4358,
      "fixedMinor": 2693
    },
    {
      "category": "health",
      "monthlyMinor": 1797,
      "fixedMinor": 0
    }
  ],
  "accounts": [
    {
      "accountId": "8f1ade5f-ab7e-4e92-9b39-acda3dad7cca",
      "currency": "EUR",
      "converted": false
    },
    {
      "accountId": "861dd66d-0c92-4971-97a9-0e9b58e331df",
      "currency": "CAD",
      "converted": true
    },
    {
      "accountId": "b0341994-b51d-42ac-b2e4-947b3377e096",
      "currency": "CAD",
      "converted": true
    },
    {
      "accountId": "8ba87825-fdf7-4262-8bc7-f2a8c43a1a2c",
      "currency": "CAD",
      "converted": true
    }
  ],
  "leftOut": []
} as const

export const transactionsPage1 = {
  "items": [
    {
      "id": "5a031c76-417a-4acb-b97d-266008e6c030",
      "accountId": "b0341994-b51d-42ac-b2e4-947b3377e096",
      "date": "2026-12-10",
      "amountMinor": -585,
      "description": "CAFE FICTIF IDP PURCHASE - 4821",
      "merchantId": "c7605a1a-fb9c-4b54-bdcc-ee7fbf5d502e",
      "category": "dining",
      "categoryByUser": false,
      "externalId": "2026000206FXCA",
      "fingerprint": "v1:c1ae4d6e6516404ee1a92556fd6c6a7565424dc506399c50b2d310993691d2bb",
      "source": "file",
      "importRunId": "ba022a44-754e-448f-b965-ca64d14f9b58",
      "createdAt": "2026-12-11T18:11:45.984Z",
      "merchantName": "Cafe Fictif",
      "uncategorised": false
    },
    {
      "id": "c4dae085-f110-4008-af69-a3d98a3b535d",
      "accountId": "b0341994-b51d-42ac-b2e4-947b3377e096",
      "date": "2026-12-10",
      "amountMinor": -11240,
      "description": "PREAUTHORIZED DEBIT FICTIVE MUTUAL INSURANCE",
      "merchantId": "f1bf7565-9151-4327-b915-ac9953ac5211",
      "category": "insurance",
      "categoryByUser": false,
      "externalId": "2026000205FXCA",
      "fingerprint": "v1:12ae1615734f91685d2fd3e8509cf43919c49f112b7099893fb9587cf4fa904d",
      "source": "file",
      "importRunId": "ba022a44-754e-448f-b965-ca64d14f9b58",
      "createdAt": "2026-12-11T18:11:45.984Z",
      "merchantName": "Fictive Mutual Insurance",
      "uncategorised": false
    },
    {
      "id": "b9c9c877-7ea5-4f21-a89a-ce48aa494612",
      "accountId": "8f1ade5f-ab7e-4e92-9b39-acda3dad7cca",
      "date": "2026-12-10",
      "amountMinor": -415,
      "description": "091226 CB****4821 BOULANGERIE FIC69LYON",
      "merchantId": "fcbbbac6-cf3b-4b1c-8225-2bb54956da70",
      "category": "groceries",
      "categoryByUser": false,
      "externalId": "2026000229FXFR",
      "fingerprint": "v1:3aefd74ba475f171285e40e2df533f262c7a9ba64437fed5124e877ed357e5fd",
      "source": "file",
      "importRunId": "ccfff08a-bd83-4241-9d77-e2efe4ee092d",
      "createdAt": "2026-12-11T18:11:45.916Z",
      "merchantName": "Boulangerie FIC",
      "uncategorised": false
    }
  ],
  "total": 439,
  "limit": 3,
  "offset": 0,
  "totals": [
    {
      "currency": "CAD",
      "count": 210,
      "inMinor": 2680034,
      "outMinor": -1963659
    },
    {
      "currency": "EUR",
      "count": 229,
      "inMinor": 1075000,
      "outMinor": -1203342
    }
  ],
  "combined": {
    "currency": "EUR",
    "rates": {
      "source": "ecb",
      "date": "2026-12-11",
      "base": "EUR",
      "rates": {
        "CAD": "1.5524"
      }
    },
    "inMinor": 2801381,
    "outMinor": -2468260,
    "convertedCurrencies": [
      "CAD"
    ],
    "leftOutCurrencies": []
  }
} as const

export const transactionsPage2 = {
  "items": [
    {
      "id": "4dbfd806-06ae-419b-a0a1-16a06c3d6fdf",
      "accountId": "8f1ade5f-ab7e-4e92-9b39-acda3dad7cca",
      "date": "2026-12-10",
      "amountMinor": -4850,
      "description": "PRLV SEPA MUTUELLE FICTIVE Mutuelle Fictive Ref Prlvt SEPA MF20260042-01 000051227",
      "merchantId": "bdb13b39-2e6d-4a75-bdcf-7b9bfe392794",
      "category": "insurance",
      "categoryByUser": false,
      "externalId": "2026000228FXFR",
      "fingerprint": "v1:b9c73f62ff9db55b7399c58eab0d32303fda1fa762379e3d8865be7e4f75e666",
      "source": "file",
      "importRunId": "ccfff08a-bd83-4241-9d77-e2efe4ee092d",
      "createdAt": "2026-12-11T18:11:45.916Z",
      "merchantName": "Mutuelle Fictive",
      "uncategorised": false
    },
    {
      "id": "f889ee76-62de-4cd0-b8b0-c5267a696f32",
      "accountId": "b0341994-b51d-42ac-b2e4-947b3377e096",
      "date": "2026-12-09",
      "amountMinor": -2403,
      "description": "EPICERIE FICTIVE IDP PURCHASE - 4821",
      "merchantId": "c01a33de-1a10-4338-a342-473d28decdbd",
      "category": "groceries",
      "categoryByUser": false,
      "externalId": "2026000204FXCA",
      "fingerprint": "v1:202557b8720e426777efe2366fee3c225cae8bde43918c56072fabdeb9d586a0",
      "source": "file",
      "importRunId": "52e88b37-3d50-44d3-a801-cf0bc11fb77f",
      "createdAt": "2026-12-11T18:11:45.974Z",
      "merchantName": "Epicerie Fictive",
      "uncategorised": false
    },
    {
      "id": "646bcc05-6093-4dff-bef3-108a2d619c36",
      "accountId": "8f1ade5f-ab7e-4e92-9b39-acda3dad7cca",
      "date": "2026-12-09",
      "amountMinor": -650,
      "description": "081226 CB****4821 BOULANGERIE FIC69LYON",
      "merchantId": "fcbbbac6-cf3b-4b1c-8225-2bb54956da70",
      "category": "groceries",
      "categoryByUser": false,
      "externalId": "2026000215FXFR",
      "fingerprint": "v1:0493fc760fa65de404f707fc7c583f5c6ec0129a5f822135ba12a9fe85dfbaa2",
      "source": "file",
      "importRunId": "aabd8533-024a-4480-9cb4-ea8af3341d1a",
      "createdAt": "2026-12-11T18:11:45.893Z",
      "merchantName": "Boulangerie FIC",
      "uncategorised": false
    }
  ],
  "total": 439,
  "limit": 3,
  "offset": 3,
  "totals": [
    {
      "currency": "CAD",
      "count": 210,
      "inMinor": 2680034,
      "outMinor": -1963659
    },
    {
      "currency": "EUR",
      "count": 229,
      "inMinor": 1075000,
      "outMinor": -1203342
    }
  ],
  "combined": {
    "currency": "EUR",
    "rates": {
      "source": "ecb",
      "date": "2026-12-11",
      "base": "EUR",
      "rates": {
        "CAD": "1.5524"
      }
    },
    "inMinor": 2801381,
    "outMinor": -2468260,
    "convertedCurrencies": [
      "CAD"
    ],
    "leftOutCurrencies": []
  }
} as const

export const transactionsLast = {
  "items": [
    {
      "id": "df5ff52e-d043-4c81-8a1a-6fc12b22a777",
      "accountId": "8f1ade5f-ab7e-4e92-9b39-acda3dad7cca",
      "date": "2026-07-02",
      "amountMinor": -805,
      "description": "BOULANGERIE FIC69LYON 010726 CB****4821",
      "merchantId": "fcbbbac6-cf3b-4b1c-8225-2bb54956da70",
      "category": "groceries",
      "categoryByUser": false,
      "externalId": "F3KJR3Z",
      "fingerprint": "v1:682f80fbf0882327e07b5487687875c7183b919e24dd9ef8bb63007fa6690395",
      "source": "file",
      "importRunId": "eca58d4e-3c66-4e59-9406-e51c0bb647cc",
      "createdAt": "2026-12-11T18:11:45.804Z",
      "merchantName": "Boulangerie FIC",
      "uncategorised": false
    },
    {
      "id": "f1f2554b-e4b8-41ca-b7a7-7af525c6c6ca",
      "accountId": "b0341994-b51d-42ac-b2e4-947b3377e096",
      "date": "2026-07-01",
      "amountMinor": -165000,
      "description": "e-Transfer sent FICTIVE LANDLORD RENT",
      "merchantId": "9072ff57-5491-45a4-a4ab-31952881f3df",
      "category": "rent",
      "categoryByUser": false,
      "externalId": null,
      "fingerprint": "v1:9a9010fdd2bbe9293769b687b18339531b149c33ec17051caf3767092caca704",
      "source": "file",
      "importRunId": "42dddff7-c30d-4bd6-8ee3-debe92c25695",
      "createdAt": "2026-12-11T18:11:45.931Z",
      "merchantName": "Fictive Landlord",
      "uncategorised": false
    }
  ],
  "total": 439,
  "limit": 3,
  "offset": 437,
  "totals": [
    {
      "currency": "CAD",
      "count": 210,
      "inMinor": 2680034,
      "outMinor": -1963659
    },
    {
      "currency": "EUR",
      "count": 229,
      "inMinor": 1075000,
      "outMinor": -1203342
    }
  ],
  "combined": {
    "currency": "EUR",
    "rates": {
      "source": "ecb",
      "date": "2026-12-11",
      "base": "EUR",
      "rates": {
        "CAD": "1.5524"
      }
    },
    "inMinor": 2801381,
    "outMinor": -2468260,
    "convertedCurrencies": [
      "CAD"
    ],
    "leftOutCurrencies": []
  }
} as const

export const alerts = {
  "items": [
    {
      "id": "56629c8b-df8d-4765-9821-db2a1f478b30",
      "accountId": "8f1ade5f-ab7e-4e92-9b39-acda3dad7cca",
      "key": "unfamiliar:8a024ec8-fe61-465c-ac53-067b7d0b25f6",
      "severity": "critical",
      "status": "open",
      "transactionIds": [
        "8a024ec8-fe61-465c-ac53-067b7d0b25f6"
      ],
      "suggestDueInDays": 0,
      "createdAt": "2026-12-11T18:11:45.903Z",
      "updatedAt": "2026-12-11T18:11:45.903Z",
      "dismissedAt": null,
      "resolvedAt": null,
      "kind": "unfamiliar",
      "merchantId": "f0e0365a-0e4b-4ea7-8fb5-5aa569fbe15e",
      "merchant": "Electromenager",
      "amountMinor": -129000,
      "currency": "EUR",
      "date": "2026-11-24",
      "usualMinor": -7526
    },
    {
      "id": "1f85be2f-ef9c-4a6a-95fb-dbb325e66236",
      "accountId": "8f1ade5f-ab7e-4e92-9b39-acda3dad7cca",
      "key": "low-balance",
      "severity": "warning",
      "status": "open",
      "transactionIds": [],
      "suggestDueInDays": 15,
      "createdAt": "2026-12-11T18:27:29.926Z",
      "updatedAt": "2026-12-11T18:27:29.926Z",
      "dismissedAt": null,
      "resolvedAt": null,
      "kind": "low-balance",
      "date": "2026-12-27",
      "balanceMinor": 26795,
      "bufferMinor": 40000,
      "currency": "EUR",
      "cause": {
        "label": "Electricite Fictive",
        "amountMinor": -6420,
        "merchantId": "cf623cd3-5fee-4099-aaaf-94ea2dcec9bb",
        "recurringId": "c6005c4e-312f-4e9e-8e78-9cb70b37b835"
      }
    },
    {
      "id": "7c999dcc-80ff-4740-827d-91a02e4e718b",
      "accountId": "861dd66d-0c92-4971-97a9-0e9b58e331df",
      "key": "duplicate:147fc5e5-900a-4547-a87a-8ecefd5e5594",
      "severity": "warning",
      "status": "open",
      "transactionIds": [
        "147fc5e5-900a-4547-a87a-8ecefd5e5594",
        "8dd76bef-bfc7-4792-9ef5-5967a1f6443b"
      ],
      "suggestDueInDays": 2,
      "createdAt": "2026-12-11T18:11:45.968Z",
      "updatedAt": "2026-12-11T18:11:45.968Z",
      "dismissedAt": null,
      "resolvedAt": null,
      "kind": "duplicate",
      "merchantId": "36bf494b-a6f5-449d-8800-2ed9b0f4b8e8",
      "merchant": "Resto Fictif",
      "amountMinor": -4875,
      "currency": "CAD",
      "date": "2026-11-28",
      "count": 2
    },
    {
      "id": "b88add91-1103-43eb-914b-7bd04b4cf26b",
      "accountId": "8f1ade5f-ab7e-4e92-9b39-acda3dad7cca",
      "key": "duplicate:98a4b5ba-b442-4bbb-88b5-a677581bfc4b",
      "severity": "warning",
      "status": "open",
      "transactionIds": [
        "98a4b5ba-b442-4bbb-88b5-a677581bfc4b",
        "d51d7a22-f6ad-46c9-89c6-512616045e5a"
      ],
      "suggestDueInDays": 2,
      "createdAt": "2026-12-11T18:11:45.882Z",
      "updatedAt": "2026-12-11T18:11:45.882Z",
      "dismissedAt": null,
      "resolvedAt": null,
      "kind": "duplicate",
      "merchantId": "4879fac6-e600-4e9c-a08e-2db6f9d1995f",
      "merchant": "Librairie Ficti",
      "amountMinor": -3490,
      "currency": "EUR",
      "date": "2026-11-12",
      "count": 2
    },
    {
      "id": "1f2a4fef-b21d-4a9d-a0aa-45f7473b92c4",
      "accountId": "b0341994-b51d-42ac-b2e4-947b3377e096",
      "key": "price-change:fdadb329-e14b-4fa3-8c99-d6a5c84fa80d",
      "severity": "info",
      "status": "open",
      "transactionIds": [
        "fdadb329-e14b-4fa3-8c99-d6a5c84fa80d"
      ],
      "createdAt": "2026-12-11T18:11:45.958Z",
      "updatedAt": "2026-12-11T18:11:45.958Z",
      "dismissedAt": null,
      "resolvedAt": null,
      "kind": "price-change",
      "merchantId": "5157d35a-8a7c-4c60-8f5c-e4d760072767",
      "merchant": "Telecom Fictif Mobilite",
      "recurringId": "67e151c5-7444-4b30-8b9b-da31b97e4666",
      "amountMinor": -7000,
      "previousMinor": -6500,
      "currency": "CAD",
      "date": "2026-11-20"
    },
    {
      "id": "79cfe659-7bbf-48de-b4a9-671678a856d5",
      "accountId": "8f1ade5f-ab7e-4e92-9b39-acda3dad7cca",
      "key": "price-change:8e3ffda8-b9a6-4a83-b34f-46f0944798d8",
      "severity": "info",
      "status": "open",
      "transactionIds": [
        "8e3ffda8-b9a6-4a83-b34f-46f0944798d8"
      ],
      "createdAt": "2026-12-11T18:11:45.882Z",
      "updatedAt": "2026-12-11T18:11:45.882Z",
      "dismissedAt": null,
      "resolvedAt": null,
      "kind": "price-change",
      "merchantId": "c868910c-21d2-4391-8183-be0bf72b4bae",
      "merchant": "Streamflix Fictif",
      "recurringId": "2ed6f324-c880-43db-aa6a-e4f0e3b1ccd9",
      "amountMinor": -1599,
      "previousMinor": -1349,
      "currency": "EUR",
      "date": "2026-11-15"
    }
  ]
} as const

export const recurring = {
  "items": [
    {
      "id": "db41d845-32d2-4125-8148-3e86ebb97f15",
      "accountId": "861dd66d-0c92-4971-97a9-0e9b58e331df",
      "key": "m:acd9bc04-6417-40f8-b4ef-84dc1c407430:out",
      "merchantId": "acd9bc04-6417-40f8-b4ef-84dc1c407430",
      "merchantName": "Streamflix",
      "category": "other",
      "cadence": "monthly",
      "usualAmountMinor": -1699,
      "lastAmountMinor": -1699,
      "previousAmountMinor": null,
      "firstDate": "2026-07-09",
      "lastDate": "2026-11-09",
      "nextExpectedDate": "2026-12-09",
      "occurrences": 5,
      "state": "active",
      "createdAt": "2026-12-11T18:11:45.948Z",
      "updatedAt": "2026-12-11T18:11:45.968Z"
    },
    {
      "id": "d90b66d3-472d-442a-b957-60f5c0b4d922",
      "accountId": "b0341994-b51d-42ac-b2e4-947b3377e096",
      "key": "m:dfc70f51-6e7c-40d9-a9b2-7cf210d1f34c:out",
      "merchantId": "dfc70f51-6e7c-40d9-a9b2-7cf210d1f34c",
      "merchantName": "Hydro Fictif",
      "category": "utilities",
      "cadence": "monthly",
      "usualAmountMinor": -9340,
      "lastAmountMinor": -11890,
      "previousAmountMinor": null,
      "firstDate": "2026-07-12",
      "lastDate": "2026-11-12",
      "nextExpectedDate": "2026-12-12",
      "occurrences": 5,
      "state": "active",
      "createdAt": "2026-12-11T18:11:45.936Z",
      "updatedAt": "2026-12-11T18:11:45.958Z"
    },
    {
      "id": "2ed6f324-c880-43db-aa6a-e4f0e3b1ccd9",
      "accountId": "8f1ade5f-ab7e-4e92-9b39-acda3dad7cca",
      "key": "m:c868910c-21d2-4391-8183-be0bf72b4bae:out",
      "merchantId": "c868910c-21d2-4391-8183-be0bf72b4bae",
      "merchantName": "Streamflix Fictif",
      "category": "other",
      "cadence": "monthly",
      "usualAmountMinor": -1599,
      "lastAmountMinor": -1599,
      "previousAmountMinor": -1349,
      "firstDate": "2026-07-15",
      "lastDate": "2026-11-15",
      "nextExpectedDate": "2026-12-15",
      "occurrences": 5,
      "state": "active",
      "createdAt": "2026-12-11T18:11:45.831Z",
      "updatedAt": "2026-12-11T18:11:45.882Z"
    },
    {
      "id": "c6005c4e-312f-4e9e-8e78-9cb70b37b835",
      "accountId": "8f1ade5f-ab7e-4e92-9b39-acda3dad7cca",
      "key": "m:cf623cd3-5fee-4099-aaaf-94ea2dcec9bb:out",
      "merchantId": "cf623cd3-5fee-4099-aaaf-94ea2dcec9bb",
      "merchantName": "Electricite Fictive",
      "category": "utilities",
      "cadence": "monthly",
      "usualAmountMinor": -6420,
      "lastAmountMinor": -8810,
      "previousAmountMinor": null,
      "firstDate": "2026-07-17",
      "lastDate": "2026-11-17",
      "nextExpectedDate": "2026-12-17",
      "occurrences": 5,
      "state": "active",
      "createdAt": "2026-12-11T18:11:45.862Z",
      "updatedAt": "2026-12-11T18:11:45.882Z"
    },
    {
      "id": "a3fd1b65-664f-4ee6-af94-fd5668e83e26",
      "accountId": "b0341994-b51d-42ac-b2e4-947b3377e096",
      "key": "m:44ca3e5b-11ee-43a6-8361-9f15a6ee7b84:in",
      "merchantId": "44ca3e5b-11ee-43a6-8361-9f15a6ee7b84",
      "merchantName": "Fictive Employer",
      "category": "income",
      "cadence": "biweekly",
      "usualAmountMinor": 184231,
      "lastAmountMinor": 184231,
      "previousAmountMinor": null,
      "firstDate": "2026-07-03",
      "lastDate": "2026-12-04",
      "nextExpectedDate": "2026-12-18",
      "occurrences": 12,
      "state": "active",
      "createdAt": "2026-12-11T18:11:45.936Z",
      "updatedAt": "2026-12-11T18:11:45.977Z"
    },
    {
      "id": "67e151c5-7444-4b30-8b9b-da31b97e4666",
      "accountId": "b0341994-b51d-42ac-b2e4-947b3377e096",
      "key": "m:5157d35a-8a7c-4c60-8f5c-e4d760072767:out",
      "merchantId": "5157d35a-8a7c-4c60-8f5c-e4d760072767",
      "merchantName": "Telecom Fictif Mobilite",
      "category": "utilities",
      "cadence": "monthly",
      "usualAmountMinor": -7000,
      "lastAmountMinor": -7000,
      "previousAmountMinor": -6500,
      "firstDate": "2026-07-20",
      "lastDate": "2026-11-20",
      "nextExpectedDate": "2026-12-20",
      "occurrences": 5,
      "state": "active",
      "createdAt": "2026-12-11T18:11:45.936Z",
      "updatedAt": "2026-12-11T18:11:45.958Z"
    }
  ]
} as const

export const merchants = {
  "items": [
    {
      "id": "ab1c20d3-d52a-4b88-ac29-ea6b54041093",
      "key": "alex fictif",
      "name": "Alex Fictif",
      "category": null,
      "categorySource": null,
      "aliases": [],
      "notes": null,
      "createdAt": "2026-12-11T18:11:45.931Z",
      "updatedAt": "2026-12-11T18:11:45.931Z",
      "transactionCount": 3,
      "totals": [
        {
          "currency": "CAD",
          "count": 3,
          "totalMinor": 20250
        }
      ]
    },
    {
      "id": "d256c5ca-1b8e-45cd-b281-32bea2736bb5",
      "key": "banque fictive visa",
      "name": "Banque Fictive Visa",
      "category": null,
      "categorySource": null,
      "aliases": [],
      "notes": null,
      "createdAt": "2026-12-11T18:11:45.931Z",
      "updatedAt": "2026-12-11T18:11:45.931Z",
      "transactionCount": 4,
      "totals": [
        {
          "currency": "CAD",
          "count": 4,
          "totalMinor": -239000
        }
      ]
    },
    {
      "id": "fcbbbac6-cf3b-4b1c-8225-2bb54956da70",
      "key": "boulangerie fic",
      "name": "Boulangerie FIC",
      "category": "groceries",
      "categorySource": "rule",
      "aliases": [],
      "notes": null,
      "createdAt": "2026-12-11T18:11:45.804Z",
      "updatedAt": "2026-12-11T18:11:45.804Z",
      "transactionCount": 72,
      "totals": [
        {
          "currency": "EUR",
          "count": 72,
          "totalMinor": -33375
        }
      ]
    }
  ],
  "total": 39,
  "limit": 3,
  "offset": 0
} as const

export const norateAccounts = {
  "items": [
    {
      "id": "ec72574f-956e-4cb8-a3d0-4c23bb6f98e8",
      "name": "…4567",
      "nameIsDefault": true,
      "institution": "900000999",
      "type": "checking",
      "currency": "CAD",
      "externalId": "099991234567",
      "bankProfileId": null,
      "createdAt": "2026-12-11T18:29:53.000Z",
      "updatedAt": "2026-12-11T18:29:53.000Z",
      "balance": {
        "date": "2026-12-11",
        "amountMinor": 941895,
        "anchorDate": "2026-12-09",
        "anchorSource": "statement"
      },
      "firstTransactionDate": "2026-11-01",
      "lastTransactionDate": "2026-12-09",
      "lastDataDate": "2026-12-09",
      "transactionCount": 40,
      "numberEnding": "4567"
    },
    {
      "id": "5f1ce515-f83f-4842-8032-a9edbd5011fd",
      "name": "…5678",
      "nameIsDefault": true,
      "institution": "13807",
      "type": "checking",
      "currency": "EUR",
      "externalId": "04012345678",
      "bankProfileId": null,
      "createdAt": "2026-12-11T18:29:52.957Z",
      "updatedAt": "2026-12-11T18:29:52.957Z",
      "balance": {
        "date": "2026-12-11",
        "amountMinor": 86923,
        "anchorDate": "2026-12-09",
        "anchorSource": "statement"
      },
      "firstTransactionDate": "2026-11-01",
      "lastTransactionDate": "2026-12-09",
      "lastDataDate": "2026-12-09",
      "transactionCount": 55,
      "numberEnding": "5678"
    }
  ],
  "total": {
    "currency": "EUR",
    "rates": null,
    "amountMinor": 86923,
    "accounts": [
      {
        "accountId": "5f1ce515-f83f-4842-8032-a9edbd5011fd",
        "currency": "EUR",
        "balanceMinor": 86923,
        "amountMinor": 86923,
        "converted": false
      }
    ],
    "leftOut": [
      {
        "accountId": "ec72574f-956e-4cb8-a3d0-4c23bb6f98e8",
        "currency": "CAD",
        "reason": "no-rate"
      }
    ]
  }
} as const

export const norateTransactions = {
  "items": [
    {
      "id": "9415c667-6e5c-439d-9c5a-bfb02b4acbd2",
      "accountId": "ec72574f-956e-4cb8-a3d0-4c23bb6f98e8",
      "date": "2026-12-09",
      "amountMinor": -2403,
      "description": "EPICERIE FICTIVE IDP PURCHASE - 4821",
      "merchantId": "0e1eedbe-25ea-45b2-906b-449170c28ba1",
      "category": "groceries",
      "categoryByUser": false,
      "externalId": "2026000204FXCA",
      "fingerprint": "v1:202557b8720e426777efe2366fee3c225cae8bde43918c56072fabdeb9d586a0",
      "source": "file",
      "importRunId": "317cd517-c07d-4697-90f9-3afd03abb0cc",
      "createdAt": "2026-12-11T18:29:53.000Z",
      "merchantName": "Epicerie Fictive",
      "uncategorised": false
    },
    {
      "id": "e2b81337-4fa4-4a77-8a59-910db83056e6",
      "accountId": "5f1ce515-f83f-4842-8032-a9edbd5011fd",
      "date": "2026-12-09",
      "amountMinor": -650,
      "description": "081226 CB****4821 BOULANGERIE FIC69LYON",
      "merchantId": "73e69242-c6bc-4bf5-b91d-32ce2d654ad8",
      "category": "groceries",
      "categoryByUser": false,
      "externalId": "2026000215FXFR",
      "fingerprint": "v1:0493fc760fa65de404f707fc7c583f5c6ec0129a5f822135ba12a9fe85dfbaa2",
      "source": "file",
      "importRunId": "431aaed4-ebea-4fb8-8207-79b09587b472",
      "createdAt": "2026-12-11T18:29:52.957Z",
      "merchantName": "Boulangerie FIC",
      "uncategorised": false
    }
  ],
  "total": 95,
  "limit": 2,
  "offset": 0,
  "totals": [
    {
      "currency": "CAD",
      "count": 40,
      "inMinor": 556443,
      "outMinor": -520315
    },
    {
      "currency": "EUR",
      "count": 55,
      "inMinor": 215000,
      "outMinor": -412626
    }
  ],
  "combined": {
    "currency": "EUR",
    "rates": null,
    "inMinor": 215000,
    "outMinor": -412626,
    "convertedCurrencies": [],
    "leftOutCurrencies": [
      "CAD"
    ]
  }
} as const

export const norateEstimate = {
  "currency": "EUR",
  "rates": null,
  "today": "2026-12-11",
  "incomeMinor": 0,
  "spendMinor": 321813,
  "committedMinor": 0,
  "committedCount": 0,
  "dayToDayMinor": 321813,
  "averageDays": 39,
  "lines": [
    {
      "category": "rent",
      "monthlyMinor": 132585,
      "fixedMinor": 0
    },
    {
      "category": "other",
      "monthlyMinor": 101856,
      "fixedMinor": 0
    },
    {
      "category": "groceries",
      "monthlyMinor": 42570,
      "fixedMinor": 0
    },
    {
      "category": "dining",
      "monthlyMinor": 14054,
      "fixedMinor": 0
    },
    {
      "category": "utilities",
      "monthlyMinor": 8430,
      "fixedMinor": 0
    },
    {
      "category": "cash",
      "monthlyMinor": 7799,
      "fixedMinor": 0
    },
    {
      "category": "shopping",
      "monthlyMinor": 5444,
      "fixedMinor": 0
    },
    {
      "category": "transport",
      "monthlyMinor": 4032,
      "fixedMinor": 0
    },
    {
      "category": "insurance",
      "monthlyMinor": 3783,
      "fixedMinor": 0
    },
    {
      "category": "health",
      "monthlyMinor": 1260,
      "fixedMinor": 0
    }
  ],
  "accounts": [
    {
      "accountId": "5f1ce515-f83f-4842-8032-a9edbd5011fd",
      "currency": "EUR",
      "converted": false
    }
  ],
  "leftOut": [
    {
      "accountId": "ec72574f-956e-4cb8-a3d0-4c23bb6f98e8",
      "currency": "CAD",
      "reason": "no-rate"
    }
  ]
} as const
