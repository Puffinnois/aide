One email, as text, with why it is where it is and what to do with it.

`components/mail/Reader.tsx`. In order: sender, date and mailbox with the triage pill; the reason banner, if any; a statement; the actions; the text; links; attachments; the closing note.

The pill says in a word or two what decided ("Always shown", "Bank", "Newsletter", "Not sorted"): `accent` in the important group, neutral elsewhere. A rule that is on is a pressed button with a check. Below 760px the sender's rules are behind one "Sender…" menu. A rule that comes from the domain is said in a sentence, with a way to the settings, since the buttons speak of the address.
