# Fantasy Draft design system

Built from the supplied screenshots and [Sleeper's new draftboard](https://sleeper.com/beta/draft/nfl/1411445922956685312).

The typefaces are DM Sans and Barlow Condensed. They match the project's existing typography choices. Color values were sampled from the supplied new-draftboard screenshot. Secondary text uses a brighter value for legibility. Position colors are consistent between board cells, player metadata and roster slots.

## Token source

`tokens.json` is the only place a token value is written. Its `tokens` list holds the base tokens. Its `web` section holds the web app's light theme, dark theme and night palette. A value in braces, such as `{--color-primary}`, reuses the base token of that name, so each value appears once.

`pnpm tokens:write` regenerates `web-app/src/design-tokens.css`, which `web-app/src/index.css` imports, and `extension/src/sidepanel/tokens.css`. Do not edit either generated file. `pnpm tokens:check` fails when a generated file differs from `tokens.json`. `pnpm verify` runs it.

## Banned decorations

Pill shapes and accent stripes read as generated filler, and they were removed after repeated corrections. Show selection and state with a tint plus a text label.

- **No pills.** Do not put `rounded-full`, `rounded-[999px]` or `var(--radius-pill)` on badges, chips, filters or buttons. Use `--radius-xs` to `--radius-lg`. Circles are fine when the sides are equal, as with avatars, status dots and radio marks (`size-*` or `aspect-square`). Phones are the exception the owner asked for (January 2027, after Sleeper's draft room): below 640px buttons and the search field take `--phone-round` and position filters are circles, both set only in `web-app/src/phone.css`.
- **No accent stripes.** Do not use a coloured or 2px-plus side border (`border-l-4`, `border-l-primary`, `border-left: 3px solid …`). Also avoid a thin bar pinned to one side, and a one-sided inset shadow 2px or wider. Neutral 1px dividers and tab underlines are fine.

`agent/no-pill-shape` and `agent/no-accent-stripe` enforce both rules in web-app and extension TSX class strings and CSS. Neither rule has a baseline exception, and a test keeps it that way.

## Clock and warning

`--color-on-clock` (#FDE047) means only "this pick is being made now". `--color-warning` (#FF8A3D dark, #8A4700 light) means caution. `agent/clock-color-scope` keeps each off the other's elements, and a token test keeps them apart in both themes.

## Contrast

Calculated color contrast ratios:
- Primary text on surface: 16.89:1.
- Secondary text on surface: 7.97:1.
- Primary action label: 14.31:1.
- Position labels: 7.67:1 or higher.

Disabled controls intentionally use a subdued treatment. Injury, position, connection and keeper states always retain labels.
