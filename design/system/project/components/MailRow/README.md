An email in a list: who, when, the subject, and one more line. Rows sit under group headings.

`components/mail/MailList.tsx`. The avatar (`size-icon-tile`) shows the sender's initials in `avatar-ink` on one of `avatar-1` … `avatar-8`, picked by a hash of the name; each fill gives 4.5:1 or more.

The last line is what matters most: the first line of the message; what became of its statement; "Handled"; in the filtered-out list, the reason, which wraps rather than truncates. A recap goes there once a model writes one.

States: default, selected (`accent-soft` with an inset `accent` edge) and handled (0.6 opacity and the word, still in its place). Sender, subject and first line truncate. The whole row is one button. A list is one stop of the Tab key: arrows, Home and End move, Enter opens and moves the focus to the reader, Escape comes back.

A group heading gives its name and count ("Not sorted · 14"), a note when the group needs explaining, and "Show 11 more" at its end.
