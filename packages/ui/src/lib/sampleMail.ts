// Sample inbox. `summary` and `actions` stand in for what the agent produces
// per message once a real mailbox is connected.
import type { Email, Rules } from './types'
import { fmtLong, inDays, startOfToday } from './dates'

// Sample mail is content, written in English whatever the interface language.
const day = (n: number) => fmtLong(inDays(n), 'en')
const toSaturday = (6 - startOfToday().getDay() + 7) % 7 || 7

export const DEFAULT_RULES: Rules = {
  categories: {
    bills: true,
    deadlines: true,
    people: true,
    security: true,
    updates: false,
    newsletters: false,
    promotions: false,
  },
  vip: [],
  muted: [],
}

export function isImportant(e: Email, rules: Rules): boolean {
  if (rules.muted.includes(e.address)) return false
  if (rules.vip.includes(e.address)) return true
  return rules.categories[e.category]
}

export function sampleEmails(): Email[] {
  return [
    {
      id: 'e1',
      from: 'Aegis Insurance',
      address: 'billing@aegis-insurance.example',
      subject: 'Payment unsuccessful: action needed',
      hoursAgo: 3,
      category: 'bills',
      body: `Hello,\n\nWe were unable to collect your monthly premium of 46.20 for policy HM-204418. Your card on file was declined.\n\nPlease update your payment method or pay manually before ${day(5)} to keep your home cover active. After that date the policy is suspended.\n\nAegis Insurance Billing`,
      summary: `Your home insurance premium (46.20) failed to go through. Cover is suspended if it is not paid by ${day(5)}. This matches the missing payment spotted on your account.`,
      actions: [{ kind: 'reminder', title: 'Pay Aegis Insurance premium (46.20)', dueInDays: 1 }],
    },
    {
      id: 'e2',
      from: 'Camille Roy',
      address: 'camille.roy@royaccounting.example',
      subject: 'Two documents missing for your tax return',
      hoursAgo: 5,
      category: 'people',
      body: `Hi,\n\nI'm finalising your return and I'm still missing two things:\n\n1. Your annual interest statement from the bank\n2. The receipt for the charitable donation you mentioned in March\n\nCould you send both by ${day(4)}? After that I can't guarantee we file before the deadline.\n\nThanks,\nCamille`,
      summary: `Your accountant needs your bank's annual interest statement and the March donation receipt by ${day(4)} to file on time.`,
      actions: [
        { kind: 'reminder', title: 'Send interest statement + donation receipt to Camille', dueInDays: 3 },
        {
          kind: 'reply',
          draft: `Hi Camille,\n\nThanks for the nudge. I'll download the interest statement from my bank and dig out the donation receipt, and send you both before ${day(4)}.\n\nBest,`,
        },
      ],
    },
    {
      id: 'e3',
      from: 'Belmont Property Mgmt',
      address: 'tenants@belmont-pm.example',
      subject: 'Rent adjustment from 1 January',
      hoursAgo: 20,
      category: 'bills',
      body: `Dear tenant,\n\nIn line with the annual index review, your monthly rent changes from 1,180.00 to 1,215.00 starting 1 January.\n\nIf you pay by standing order, please update the amount before the January payment.\n\nBelmont Property Management`,
      summary: 'Rent goes from 1,180 to 1,215 a month starting 1 January. Your standing order needs updating before then.',
      actions: [{ kind: 'reminder', title: 'Update rent standing order to 1,215', dueInDays: 20 }],
    },
    {
      id: 'e4',
      from: 'Northwind Labs HR',
      address: 'hr@northwindlabs.example',
      subject: 'Benefits enrolment closes this week',
      hoursAgo: 26,
      category: 'deadlines',
      body: `Hi all,\n\nA reminder that the benefits enrolment window closes on ${day(4)} at 18:00. If you do nothing, your current selections roll over, except the commuter benefit, which must be re-elected every year.\n\nHR Team`,
      summary: `Benefits enrolment closes ${day(4)} at 18:00. Everything rolls over except the commuter benefit, which you must re-select or lose.`,
      actions: [{ kind: 'reminder', title: 'Re-elect commuter benefit in HR portal', dueInDays: 2 }],
    },
    {
      id: 'e5',
      from: 'Your Bank',
      address: 'security@yourbank.example',
      subject: 'New sign-in to your account',
      hoursAgo: 49,
      category: 'security',
      body: `We noticed a sign-in to your online banking from a new device (Windows, Vilnius, LT).\n\nIf this was you, no action is needed. If not, change your password and contact us immediately.`,
      summary: 'Sign-in to your online banking from a new device in Vilnius, two days ago. Same city and day as the unfamiliar 249.00 card payment.',
      actions: [{ kind: 'reminder', title: 'Call bank: unknown sign-in + 249.00 charge', dueInDays: 0 }],
    },
    {
      id: 'e6',
      from: 'Léa Martin',
      address: 'lea.martin@mail.example',
      subject: 'Dinner Saturday?',
      hoursAgo: 7,
      category: 'people',
      body: `Hey! We're getting a few people together Saturday around 19:30 at ours. Are you in? Let me know by Thursday so I can sort food.\n\nLéa`,
      summary: 'Léa is inviting you to dinner at theirs on Saturday at 19:30 and wants an answer by Thursday.',
      actions: [
        { kind: 'reply', draft: `Hey Léa,\n\nI'm in! Saturday 19:30 works. Tell me what I can bring.\n\nSee you then` },
        { kind: 'reminder', title: 'Dinner at Léa’s, 19:30', dueInDays: toSaturday },
      ],
    },
    {
      id: 'e7',
      from: 'Streamly',
      address: 'no-reply@streamly.example',
      subject: 'An update to your plan price',
      hoursAgo: 150,
      category: 'bills',
      body: `Your Standard plan is now 15.99 per month (previously 13.49). The new price applies from your latest billing date. You can change or cancel your plan anytime in Account settings.`,
      summary: 'Streamly raised your plan from 13.49 to 15.99 a month. The higher charge already went out this month.',
      actions: [{ kind: 'reminder', title: 'Decide whether to keep Streamly at 15.99', dueInDays: 7 }],
    },
    {
      id: 'e8',
      from: 'Okafor Dental',
      address: 'appointments@okafordental.example',
      subject: 'Appointment confirmed',
      hoursAgo: 30,
      category: 'deadlines',
      body: `Your check-up with Dr. Okafor is confirmed for ${day(9)} at 09:30. Please arrive 10 minutes early. To reschedule, reply at least 24 hours before.`,
      summary: `Dental check-up confirmed for ${day(9)} at 09:30. Reschedule at least 24 hours ahead.`,
      actions: [{ kind: 'reminder', title: 'Dentist: Dr. Okafor, 09:30', dueInDays: 9 }],
    },
    {
      id: 'e9',
      from: 'Parcelo',
      address: 'tracking@parcelo.example',
      subject: 'Your parcel is out for delivery',
      hoursAgo: 2,
      category: 'updates',
      body: 'Your parcel from Volt Electronics is out for delivery today between 13:00 and 17:00.',
      summary: 'Parcel from Volt Electronics arrives today between 13:00 and 17:00.',
      actions: [],
    },
    {
      id: 'e10',
      from: 'The Daily Digest',
      address: 'hello@dailydigest.example',
      subject: '5 things to know this morning',
      hoursAgo: 6,
      category: 'newsletters',
      body: 'Markets, tech and the story everyone is talking about today…',
      summary: 'Daily news roundup.',
      actions: [],
    },
    {
      id: 'e11',
      from: 'Atelier Nord',
      address: 'news@ateliernord.example',
      subject: '48 hours only: 30% off everything',
      hoursAgo: 9,
      category: 'promotions',
      body: 'Our winter sale starts now. Use code WINTER30 at checkout.',
      summary: 'Sale: 30% off for 48 hours.',
      actions: [],
    },
    {
      id: 'e12',
      from: 'CodeHost',
      address: 'notifications@codehost.example',
      subject: '[dynamic-cv] Dependency update available',
      hoursAgo: 12,
      category: 'updates',
      body: 'A dependency in your repository has a new minor version available.',
      summary: 'Automated dependency update notice.',
      actions: [],
    },
    {
      id: 'e13',
      from: 'Pulse Fitness',
      address: 'members@pulsefitness.example',
      subject: 'New class schedule for December',
      hoursAgo: 28,
      category: 'newsletters',
      body: 'Check out the new spin and yoga slots this December.',
      summary: 'Gym class schedule for December.',
      actions: [],
    },
    {
      id: 'e14',
      from: 'Glide Rides',
      address: 'promo@gliderides.example',
      subject: 'We miss you: 20% off your next 3 rides',
      hoursAgo: 52,
      category: 'promotions',
      body: 'Come back and ride with 20% off, valid this week only.',
      summary: 'Ride discount offer.',
      actions: [],
    },
  ]
}
