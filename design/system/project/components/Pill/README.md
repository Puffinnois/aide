A short state label. Severity pills carry a word and a colour; the tag is a neutral category label.

- `.pill.critical` "Urgent", `.pill.warning` "Check", `.pill.info` "FYI" lead an alert title.
- "Missing" marks a recurring payment that has not appeared; "Flagged" marks a transaction an alert points at.
- `.tag` names a category and has no state meaning.

Pills use the `overline` style (11.5px, weight 650) with 0.04em tracking, not uppercased, and `space-2` side padding, as drawn in the stage 2 screens. They never wrap.

You provide one or two words. The word carries the meaning; the colour only reinforces it. Do not invent new colours for new states: pick the closest of the three severities.
