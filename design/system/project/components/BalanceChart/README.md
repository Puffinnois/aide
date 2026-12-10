Account balance over time: 30 days of history as a solid line, 30 days of projection as the same line dashed.

You provide a series of daily balances with a flag for projected days and the events on each day, the user's safety buffer, and a money formatter.

Rules: one y-axis starting at or below zero; history is a solid 2px `series` line with a faint area fill, the projection is the same line dashed; a vertical `axis` rule marks today; the safety buffer is a dotted `warning` line with a text label. Only events that shape the curve are labelled (the largest outflow and inflow), in `text-2` beside a dot. Hovering shows a crosshair and a readout with the date, balance, whether it is projected, and that day's events. The legend distinguishes actual from projected by line style, not colour.
