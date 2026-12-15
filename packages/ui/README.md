# @guestrole/ui: the GuestRole design system

One package for every GuestRole app (web today, admin and any later app): design tokens,
fonts, icons and the shared React components. Figma is the visual source:
[GuestRole.com](https://www.figma.com/design/FgfMtUW5l8kMDrDPBgliF5/GuestRole.com). This
package is how Figma reaches code. When the design changes, change it here first.

## Rules (every person and agent, every design task)

These are strict. A PR that breaks one is not ready.

1. **Tokens only.** Colours, type, radii and page widths come from `src/theme.css`. Never
   write a hex value, `text-[15px]`, `rounded-[7px]`, `max-w-[1000px]` or a Tailwind palette
   colour (`gray-500`, `blue-600`) in an app. If the design needs a value that has no token,
   add the token here (with a comment saying where it is used), then use it.
2. **Reuse components before writing markup.** Check the catalogue below first. If a pattern
   shows up in two places, or in two apps, it moves into this package. Page-specific
   compositions (a hero collage, an illustration) stay in the app.
3. **Icons are Material Symbols Outlined, through `<Icon name>`.** No inline SVG icons, no
   icon packages, no PNG icons. Find names at fonts.google.com/icons. 14px icons use weight
   400, larger ones 600 (the component's default).
4. **The logo is `<Logo />`.** Never redraw, recolour or retype the wordmark.
5. **Type comes from the scale.** `text-title`, `text-heading`, `text-subheading`,
   `text-body`, `text-small`, `text-label`, `text-micro`. Each class sets size, line height,
   tracking and weight together. Only add `font-medium` where Figma has a Medium weight on
   body text (buttons, nav links).
6. **Accessible by default.** One `h1` per page (`<SectionIntro level={1}>` or an `h1`), real
   `<button>` for actions and `<a>` (`ButtonLink`) for navigation, every input labelled
   (`<TextField label>`), decorative images `alt=""`, meaningful ones described. Keep visible
   focus styles.
7. **Responsive.** Figma frames are 1280px desktop. Build mobile-first with `sm:`/`md:`
   breakpoints and check 390px and 1280px before a PR.
8. **Check against Figma.** Screenshot the page at 1280px and compare it with the frame
   (spacing, sizes, colours, copy). Copy is the design's, word for word, unless the product
   owner changes it.
9. **Changing a token or component changes every app.** Say so in the PR, list the screens
   affected, and keep `src/tokens.ts` in step with `theme.css` (a test enforces it).
10. **No new UI libraries** (component kits, CSS-in-JS, icon sets) without the CTO's yes.

## Using it in an app

```bash
pnpm --filter <app> add @guestrole/ui@workspace:*
```

```css
/* the app's main CSS file */
@import 'tailwindcss';
@import '@guestrole/ui/theme.css';
```

```tsx
import { ButtonLink, Card, Icon, Section, SectionIntro } from '@guestrole/ui';
```

The app must use Tailwind v4 (Vite plugin). `theme.css` loads the fonts (DM Sans, Material
Symbols, self-hosted via Fontsource) and tells Tailwind to scan this package's components.

## Tokens (`src/theme.css`)

| Kind    | Classes                                                                                                                                                                    | Values                                   |
| ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| Text    | `text-ink`, `text-ink-muted`, `text-surface` (on dark), `text-success`, `text-danger`                                                                                      | #171717, #717171, #fff, #006d30, #b91c1c |
| Fills   | `bg-surface`, `bg-surface-muted`, `bg-surface-inverse`, `bg-surface-black`, `bg-success-container`                                                                         | #fff, #f7f7f7, #171717, #000, #c5ffca    |
| Lines   | `border-line`                                                                                                                                                              | #e5e5e5                                  |
| Type    | `text-title` 22/28 · `text-heading` 18/24 · `text-subheading` 16/22 (semibold) · `text-body` 14/21 · `text-small` 13/19 · `text-label` 12/16 · `text-micro` 11/14 (medium) | DM Sans, optical size 14                 |
| Radius  | `rounded-tile` 8 · `rounded-control` 10 · `rounded-card` 12 · `rounded-panel` 16 · `rounded-full` (buttons, pills)                                                         |                                          |
| Width   | `max-w-page` 1024 (content column) · `max-w-intro` 672 (section heading)                                                                                                   |                                          |
| Spacing | Tailwind's 4px scale. The design uses 4, 8, 12, 16, 20, 24, 32 and 48 (section padding).                                                                                   |                                          |

Opacity on tokens is fine (`text-surface/75`, `bg-surface-black/75`), as in Figma.
For non-CSS uses (image rendering, emails, charts) import values from `@guestrole/ui/tokens`.

## Components

| Component               | Use for                                                                                                                                 |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `Button` / `ButtonLink` | Pill actions. `variant`: `primary` (ink), `secondary` (white, on dark), `outline`. `size`: `md`, `sm`. `block` for full width.          |
| `Card`                  | Any rounded surface. `tone`: `surface`, `muted`, `outline`, `inverse`, `black`. `radius`: `card`, `panel`, `control`. Padding is yours. |
| `Section`, `Container`  | Page bands (`tone`: `surface`, `muted`, `inverse`) with the 1024px column and 48px padding.                                             |
| `SectionIntro`          | Section title + lead. `level={1}` for the page's h1, `inverse` on dark bands.                                                           |
| `Icon`                  | Material Symbols glyph. `size` 14, 16, 18, 22. Decorative unless given a `label`.                                                       |
| `Pill`                  | Static rounded label (preview buttons, prices). Not clickable.                                                                          |
| `StatusBadge`           | Green status ("Ready", "Submitted").                                                                                                    |
| `Tag`                   | Small grey attribute tag ("Front-Facing").                                                                                              |
| `CheckList`             | List with a 14px mark: `check_circle`, `check` (on dark), `close` (red, downsides).                                                     |
| `CopyButton`            | Small outlined pill that copies `value` to the clipboard and shows "Copied".                                                            |
| `TextField`             | Labelled input on a muted fill, with `hint` and `error`.                                                                                |
| `Logo`                  | Mark + wordmark, or `markOnly`.                                                                                                         |
| `cn()`                  | Join class names.                                                                                                                       |

## Adding or changing something

1. Find it in Figma and name it by what it is for (`surface-muted`, not `grey-2`).
2. Token: add it to `@theme` in `theme.css` and to `tokens.ts`. Component: add it under
   `src/components/`, export it from `src/index.ts`, document it in the table above, and add
   a test when it has behaviour (accessibility, defaults).
3. Run `pnpm --filter @guestrole/ui test typecheck lint`, then check every app that uses it.

## Known gaps

- Only the W01 homepage has been read from Figma so far. Studio, fan and admin screens may
  add tokens and components: add them here as those screens are built.
- The Material Symbols font is the full variable font (about 740 KB). Subsetting it to the
  icons we use is a follow-up before launch.
