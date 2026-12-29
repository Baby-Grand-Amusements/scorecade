// "all: initial" on the wrapper stops anything inherited from the page, except being hidden. Sizes are in
// px, or in em of the wrapper's own size, because some games set a page font of only a couple of pixels.
export const css = `
:host { display: flex; flex-direction: column }
:host([hidden]), [hidden] { display: none !important }
.box {
  all: initial; visibility: inherit; display: block; flex: 1 0 auto; box-sizing: border-box; padding: var(--score-gap, 12px);
  font: 400 var(--score-size, 16px)/1.4 var(--score-font, system-ui, sans-serif);
  color: var(--score-text, #1c1c1f); background: var(--score-surface, #fff);
  border: 1px solid var(--score-line, #d8d8df); border-radius: var(--score-radius, 8px);
}
/* Whatever a game does to the frame. Not its height, which may be on its way here. */
.empty { margin: 0 !important; padding: 0 !important; min-height: 0 !important; border: 0 !important; background: none !important; box-shadow: none !important }
.head, .line, .links { display: flex; flex-wrap: wrap; align-items: center; gap: calc(var(--score-gap, 12px) / 2) }
.rows, .note { display: grid }
.rows > *, .note > * { grid-area: 1 / 1; min-width: 0 }
.rows, .main { transition: opacity .15s }
.rows > p { place-self: center; text-align: center }
/* Old rows dim, and waiting is mentioned, only if the answer is slow. A quick one just appears. */
.stale { opacity: .4; transition: opacity .2s .15s }
.soon { animation: soon .2s .4s both }
@keyframes soon { from { opacity: 0 } }
[part~=result]:empty, #problem:empty { margin: 0 !important; padding: 0 !important; border: 0 !important; background: none !important; box-shadow: none !important }
.ghost, .empty { pointer-events: none !important }
.head { justify-content: space-between; margin-bottom: calc(var(--score-gap, 12px) / 2) }
.title, .which, label, .me td { font-weight: 700 }
.tabs { display: flex; flex-wrap: wrap }
.which { margin-left: -.5em }
p { margin: 0 }
form, .links, .sure, form > * + *, .sure > * + * { margin-top: calc(var(--score-gap, 12px) / 2) }
.quiet, .you, th { color: var(--score-muted, #5b5b66) }
.small, .you { font-size: .85em }
label { display: block }
/* What is wrong with a name takes the place of the rule, and there is room for all it may say, so nothing moves. */
:not(:empty) + #rule, .spare { visibility: hidden }
button, input { font: inherit; letter-spacing: inherit; border-radius: calc(var(--score-radius, 8px) * .75) }
button { cursor: pointer; touch-action: manipulation }
input {
  flex: 1 1 9em; min-width: 0; box-sizing: border-box; padding: .4em .6em; -webkit-user-select: text; user-select: text; touch-action: auto;
  color: var(--score-text, #1c1c1f); background: var(--score-surface, #fff); border: 1px solid var(--score-muted, #5b5b66);
}
::placeholder { color: var(--score-muted, #5b5b66); opacity: 1 }
.main { padding: .4em 1em; border: 1px solid transparent; color: var(--score-on-accent, #fff); background: var(--score-accent, #1a56c4) }
.main[aria-disabled=true] { opacity: .6; transition-delay: .15s }
.link, .tab { padding: .3em .5em; border: 0; background: none; color: var(--score-accent, #1a56c4) }
.link { padding: .3em 0; text-decoration: underline }
.links, .line { column-gap: 1em }
.tab { transition: color .12s, background-color .12s }
.which .tab { color: var(--score-muted, #5b5b66) }
.tab[aria-pressed=true] { color: var(--score-on-accent, #fff); background: var(--score-accent, #1a56c4) }
.which .tab[aria-pressed=true] {
  color: var(--score-text, #1c1c1f); background: none;
  text-decoration: underline var(--score-accent, #1a56c4); text-decoration-thickness: .15em; text-underline-offset: .35em;
}
/* Phones zoom the whole page when a box with smaller letters is tapped. Fingers need some room, whatever the size. */
@media (pointer: coarse) { input { font-size: max(16px, 1em) } button { min-height: 24px } }
:focus-visible { outline: 2px solid var(--score-text, #1c1c1f); outline-offset: 2px }
table { width: 100%; align-self: start; border-collapse: collapse; font-variant-numeric: tabular-nums }
td { padding: .3em .4em; border-top: 1px solid var(--score-line, #d8d8df); text-align: left }
td:first-child { width: 1%; color: var(--score-muted, #5b5b66); text-align: right; white-space: nowrap }
td:nth-child(2) { overflow-wrap: anywhere }
td:last-child { text-align: right }
.apart td { border-top: 2px dashed var(--score-muted, #5b5b66) }
.spare td { border-color: transparent }
.sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap }
@media (prefers-reduced-motion: reduce) {
  * { transition: none !important; animation-duration: 1ms !important }
}
`
