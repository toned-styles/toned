# `@toned/compiler`

`@toned/compiler` connects Toned declarations to their source. Its language
server, CLI, inspector and programmatic edit operations use the same bounded
source index. It is optional: normal core/React imports do not load TypeScript,
filesystem or editor code. Install it as a development dependency alongside Toned.

Source extraction is not required to build or render styles. Explicit sheet
inventories passed to `@toned/core/build` remain authoritative for CSS delivery;
the source index adds editor intelligence, diagnostics and scoped edits on top.

## Source intelligence

```ts
import {
  DesignProject,
  proposeValueEdit,
  applyDesignEdit,
} from '@toned/compiler'

const project = new DesignProject()
project.update('file:///app/button.ts', sourceText, 1)
const page = project.query({ kind: 'sheet', limit: 50 })
// Follow page.next using query({ ...filter, offset: page.next }).
const declarations = project.query({
  owner: 'buttonStyles',
  kind: 'declaration',
  limit: 50,
})
```

The graph includes systems, finite token vocabularies, sheets, parts, literal
values, variant axes, component families and declared module dependencies. Each
node has UTF-16 source ranges, an owning declaration and a condition path. Source
revisions invalidate changed documents; warm navigation and completion reuse the
index. Shared symbolic bindings and token vocabularies invalidate through recorded
import dependencies, including unresolved import candidates and reexports. An
unrelated source edit does not discard a system vocabulary. Token names and
finite diagnostic domains reuse the same vocabulary objects across consumers.
`statistics` reports parse/reuse counts and symbolic-resolution cache work.
`dispose()` releases the retained indexes and caches.

Source analysis never executes application modules, token resolvers or factories.
It reads supported static object/factory declarations and local type definitions.
Computed JavaScript, unsupported control flow, imported type domains and spreads
that cannot be established statically are explicitly opaque. The TypeScript
service remains authoritative for type checking; the runtime plan and renderer
remain authoritative for precedence and resolved values. A dependency report is
an impact inventory, not proof that every affected rendering has been exercised.

Default budgets are 4096 documents, 32 million source characters, one million
characters per document and 20,000 design nodes per document. Queries return at
most 500 nodes and include total/next/revision. Narrow the workspace or adjust
supported limits explicitly when an index is incomplete.

See [source analysis boundaries](./SOURCE.md) for the supported syntax, symbol
resolution, per-operation budgets and edit validation. These limits also apply
to the LSP, inspector and CLI; an opaque source expression stays opaque through
each interface.

## Language server and CLI

```sh
toned-lsp --stdio
toned inspect ./src sheet
toned inspect ./src declaration --offset=0 --limit=100
toned propose ./src '<JSON scoped edit request>'
```

Configure an LSP 3.17 client to run `toned-lsp --stdio` for TypeScript, TSX,
JavaScript and JSX files, alongside its usual TypeScript language server.
Completion, hover, definition, references, document symbols, diagnostics and
literal-value code actions share the design index. Open-document snapshots
take precedence over disk. The server requests full-document synchronization:
this lets it discard oversized text while retaining a bounded open marker, then
recover on the next valid snapshot without losing unsaved-editor ownership.
Parsing is coalesced and restricted to changed documents; this trades
additional editor-to-server bytes for bounded memory and reliable recovery.
Closed files are restored from disk; watched
file notifications refresh unopened documents. Clients with dynamic file watching
receive registrations; other clients must send `workspace/didChangeWatchedFiles`.
Workspace roots are fixed at initialization (restart after changing roots).

Custom JSON-RPC requests:

| Request             | Input                        | Result                                    |
| ------------------- | ---------------------------- | ----------------------------------------- |
| `toned/inspect`     | query filters, offset, limit | bounded design page                       |
| `toned/statistics`  | none                         | work counts and workspace indexing status |
| `toned/proposeEdit` | scoped edit request          | change report + versioned WorkspaceEdit   |

`toned.setValue` is an explicit execute-command operation that asks the editor to
apply that edit. Open documents carry their editor version; closed documents use
`version: null` as required by LSP, while the proposal still validates the indexed
source revision. The editor controls applying closed-file edits.

For embedding, `@toned/compiler/lsp` exports
`startLanguageServer({ input, output })`, returning an idempotent `dispose()`.
Without a transport, `@toned/compiler/language-service` exports
`DesignLanguageService` and `DesignProject` alone. That entry imports no Node
built-in and no LSP transport, so it bundles for a browser or a Web Worker: feed
it documents with `project.update(uri, text, version)` and call `hover`,
`completions`, `diagnostics`, `definition`, `references` and `symbols` directly.
The docs playground runs it this way beside TypeScript's own language service.
The server accepts up to 16 file workspace roots. Initial indexing yields between
files, skips generated/dependency directories and reports budget failures.
No whole-project typecheck runs on a completion request.

Interactive requests prioritize the requested document and its current transitive
imports. During the initial scan they can read an included dependency closure
(up to 256 files / 1024 candidate reads), while completion remains marked
incomplete until the workspace scan finishes successfully. Initial, eager and
watched disk reads share a per-URI queue: at most 128 active files, each with one
coalesced subsequent read after the active writer settles. Publication rechecks
editor ownership; unsaved buffers always win. Delete notifications read current
disk state too, so a recreated file wins over an earlier deletion notification.
Background editor updates yield after eight files or six milliseconds; diagnostics coalesce per
open document and do not republish identical content for the same version.
Workspace-wide inspection and reference requests flush pending snapshots before
querying. Requests recheck versions after yielding, accept protocol cancellation,
and are limited to 32 concurrent operations, 64 revalidation passes and a
15-second cooperative deadline. Traversal retains only indexed or pending module
targets, bounded by the project/open-document budgets; it does not accumulate
negative lexical candidates or reject large closures at an arbitrary candidate
count. Per-document dependency revisions include transitive reexports and missing
import candidates, so a newly indexed dependency invalidates a yielded traversal.
When only the requested buffer is pending, it is processed without a closure walk.
An individual bounded file parse is synchronous and cannot be interrupted midway.
Admission limits and expired requests return `ServerCancelled`; unresolved
document churn returns `ContentModified`, allowing the client to retry current work.

Symbolic binding caches retain at most 512 entries and 100,000 conservatively
counted graph nodes/member edges; a single graph above 20,000 is not retained.
The consumer vocabulary cache and LSP text-document cache each retain at most
256 entries. URI indexes remove cache entries directly on invalidation/eviction.
Diagnostic publication state is owned by the bounded open-document set and is
released on close/dispose. `toned/statistics` also reports diagnostic work,
pending editor work and observational process memory. These process snapshots
are not a retained-heap measurement or a leak guarantee. See
[authoring benchmarks](../../benchmarks/design-tools.md) for measured limits.

An edit request supplies `nodeId`, `value`, `expectedVersion` and
`scope: { uri, owner, path? }`. `proposeValueEdit` returns an exact before/after
patch; `applyDesignEdit(text, version, change.edit)` validates the revision and
preimage and returns new text. These pure APIs do not write files. Proposals
cannot edit opaque expressions or escape their declared source scope. Run the
project's typecheck/build and relevant contract tests after applying a patch.

## Inspector and persistence

The [browser inspector](./inspector/README.md) edits the same declarations using
an async transport. The [source bridge](./bridge/README.md) supplies development
persistence for an explicit file allowlist, version checks and issued proposals.
An inspector integration passes source URI/sheet/part selection explicitly; it
must not guess a shared token's ownership from a computed color. Inspector code
has no runtime compiler imports and does not require React or a JSX pragma.

Import browser UI and its HTTP transport from `@toned/compiler/inspector`.
Import filesystem persistence, the HTTP handler and `sourceBridgePlugin` from
`@toned/compiler/bridge` in development server code. The Vite plugin uses an
explicit file allowlist and exposes `virtual:toned-source-bridge` only during
development; its capability and write transport must stay out of production
entries. The bridge documentation covers cancellation, atomic replacement and
the remaining race with unrelated external file writers.

## Verification and interchange

- [Contracts](./contracts/README.md): bounded scenarios, measured policies and
  counterexamples with declaration provenance. Missing observations produce an
  inconclusive result. Sampling is explicitly reported; it is not exhaustive or
  pairwise coverage.
- [DTCG](./tokens/README.md): explicit import/export, metadata/alias retention,
  theme mapping and finite context resolution. Unsupported types are diagnosed;
  this is a documented subset, not a claim of complete DTCG conformance.

These tools do not replace the build's explicit sheet inventory. Use
`buildStyles` from `@toned/core/build` and its manifest to deliver CSS, and
`renderer.explain` to connect contract failures to resolved declaration origins.

## Importing a page

`toned import <page.html> --system <module|none> --out <dir>` turns a static
HTML+CSS page into sketches for the sketch studio. Add `--root <dir>` to resolve
absolute asset paths such as `/css/site.css`, `--replace` to overwrite an
existing output directory and `--sketch-module <path>` to choose where sketches
import `defineSketch` from (default `../define.ts`). Run the CLI with Bun.

The importer reads the page's `<style>` blocks, local stylesheets, inline
`style` attributes and scripts. It writes these files:

- `<section>.sketch.tsx`: one per top-level section. Elements that match the
  same rules share a part, and each part's styles are folded in cascade order.
  Media queries become site keys (`@sm` to `@xl`, `@can-hover`) or a raw
  `@media` key. Ancestor state becomes `@within` a context, and classes that
  scripts toggle become `data-*` states.
- `<section>.styles.ts` and `<section>.tsx` (only with `--system none`): the
  port. The styles file is the sketch's parts as `brand.stylesheet({...})`,
  each raw value replaced by the tokens its outcome names, with the same
  nesting. The component renders the sketch's markup as the stylesheet's elements
  (`const S = createElements(heroStyles)`, then `<S.Title as="h1">`); a class
  structural rule still reads, or a script lists or writes, is the element's
  `className`, which toned composes into the part's own. A class a script only
  selects is a hook, not a class: the element carries it as `data-hook` (`<S.Card
data-hook="card">`) and the script's selectors read `[data-hook~=card]`, so
  no stylesheet can reach it. Asking an element whether it has a class
  (`p.classList.contains('ios')`) is selecting it too: the call becomes
  `p.matches('[data-hook~=ios]')`. A hook named in script text the import cannot
  read as a selector is listed in the report. Elements that differ only by the custom
  properties their style attributes set (`style="--k:3"` on each frame of a
  sequence) share one part: each property is a variant axis of the sheet, and
  each element has a provider of its own passing its value
  (`<S k="3"><S.Img as="img" /></S>`). An element that reads a state its
  section provides keeps a part per value, since a provider of its own would
  not share that state. The
  document section writes only its styles; the app spreads its `Html` and
  `Body` parts on its own `<html>` and `<body>`. A value with no token outcome
  stops the import with its section, part and key.
- `structural.css`: rules with no toned form, each with the reason and its
  source line. A rule whose subject a script builds, and that is not a built
  part, stays structural only when
  a built element can match it where the script puts it: the import follows
  each built fragment into the containers the script selects (through
  variables, loops, iteration callbacks, mount functions, selectors held in
  constants and `if (el.matches(…))` guards). An element a factory function
  returns goes where its call is inserted, and one put in an element's
  `parentElement` goes beside that element. A fragment whose container is in
  no page goes nowhere. A rule that matches no markup and that no built element
  can reach where it lands is dropped as unused. A bare rule for a class no
  markup carries, which the page uses elsewhere only as the state of a part
  (`.sw` beside `.card.sw`), reaches that part by its name alone: the report
  lists it as a name clash and the sheet leaves it out. An element the script builds
  and only passes on, to a call or a `return` the import does not follow, may
  go anywhere; one only kept, drawn or given to a constructor, like a
  preloaded image or a canvas made into a texture, never reaches the page.
  A rule that only pauses or stops animations (`animation-play-state`,
  `animation: none`) on every descendant of a part (`.viz *`, `.viz *::after`)
  is a style of each descendant something animates, under the rule's
  conditions (`'@reduced-motion': { animation: 'none' }` on that part); when
  the page's own `*` stop already covers it, it is the animation's
  `reducedMotion` instead. Such a rule reaches a built element only
  when a rule may give it an animation or a script writes CSS animation text
  (`@keyframes`, `animation:`, `el.style.animation =`). A built element the
  browser renders no box for (`<link>`, `<meta>`, `<template>`, the
  `<source>` and `<track>` of a media element) takes only a rule that sets
  `display`. A class a script adds to an element it selects
  (`$('#turn').classList.add('swap')`) reaches a built element only when a
  built element can be what that selector selects; one added to an element
  the import cannot follow may reach any.
- `built.styles.ts` and `built.tsx`: the parts of the elements scripts build.
  A built element is a part when the import knows where it lands and the
  script writes its whole class value as a constant (`class="fill"` in markup
  it builds, or `el.className = 'fill'`), no script toggles that class as a
  state, and no head script writes it. A state class the script adds after
  (`el.classList.add('on')`) is no part of the value: it becomes `data-on`
  on the part, and a rule on `.fill.on` is the part's `:on` state. A name a script only selects goes on
  the built element as `data-hook="fill"` beside the part's class, and the
  script's selectors read the hook, as they do for markup. A name a script
  writes only into whole values that are parts is a hook too when it also
  selects it, and the markup's elements of that name carry the hook instead
  of the class; a name it writes only into parts and never selects leaves
  the markup altogether. A name a script both sets and selects any other way
  stays beside the part's class as it is. A name a script writes and styles
  itself, in a stylesheet it injects, is that script's own: a class prefix
  leaves it as it is there, though the markup carries the same name, and the
  import reads none of that script's mentions of it as the page's class. A
  string read after a class list call has closed is data, not a class: a
  prefix leaves `duo.dataset.front = p.classList.contains('ios') ? 'ios' :
'and'` storing `ios` and `and`. An element a script makes and gives only
  state classes (`ni = new Image(); ni.className = 'out'`) is the part of
  its tag: the script makes it as
  `Object.assign(new Image(), { className: tonedBuilt('<img>') })` and sets
  its states as attributes. Every copy of a value
  is one part. A copy that matches more rules than the others reads them
  under a valued context, `@within built-fill=v1`, that the page element
  holding it provides with `$context: 'built-fill=v1'`; copies a rule's list
  matches through different selectors (`img, video`) read it alike, and an
  element bound by a conditional (`v ? createElement('video') : new Image()`)
  is each element it may be; a value whose copies
  cannot be told apart by where they sit stays in the built layer. A state a
  script sets on a page element and only built parts read (`.bars.in .fill`)
  is provided by the page element that holds those parts, so `#bars` carries
  `$context: 'bars'` though no markup element reads it.
  `<Built />` renders `<BuiltParts>` from `@toned/react`, which publishes each
  part's class, and the effects write `tonedBuilt('fill')` where the class
  value was. A class a rule of the built layer still reads is written beside
  it, and so is a name the script styles itself (grain.js writes
  `'grain box ' + tonedBuilt('grain box')`, since its own `.grain.box` rule and
  selectors read it). A tag without a class in markup a script builds is a part too, keyed
  `<li>`: the effects write `class="' + tonedBuilt('<li>') + '"` into every
  such tag. The tag stays in the built layer when the script also makes one
  with `createElement` or a constructor, puts it in the page and gives it
  no class (one the script gives a constant class, `el.className = 'layer'`,
  carries that class; one it only preloads never reaches the page), writes
  it where the import cannot follow, or an expression in its attributes may write a class. An element
  no rule styles is no part, and keeps its class as written.
- `page.tsx`: the page's sections in body order, inside the page's own
  `<main>`, after `<Built />` when scripts build parts.
- `head.ts`: the head as data in a router's head shape: `<html>` and `<body>`
  attributes, the title, meta, links and scripts in document order. An inline
  head script runs before first paint, so it stays a head script, rewritten
  like the effects. A stylesheet the import read is left out.
- `effects.js`: the body's inline scripts, with `classList` toggles rewritten to
  `data-*` attributes (a constant `className` holding a state keeps its other
  classes and sets the state after: `ni.className = 'out'` becomes
  `ni.className = ''; ni.toggleAttribute('data-out', true)`), then the
  external scripts the body loaded. It is the
  page's own JavaScript, so it is a `.js` file exporting `runEffects`. A static
  page, rendered on the server and not hydrated, runs it as the original did:
  its text and `runEffects()` in an inline module script at the end of the
  body. A page that hydrates calls `runEffects` after it mounts.
- `vocabulary.ts` and `brand.ts` (only with `--system none`): colours, type
  roles, radii, shadows, materials, widths, fluid sizes, easings and durations,
  clustered from the page's values.
- `report.json` and `report.md`: the outcome of every declaration.

Every declaration gets exactly one outcome. It is a token, raw (with a reason)
or structural (with a reason). If the number of outcomes differs from the
number of declarations, the import throws. `--system <module>` matches values
against that module's exported `vocabulary` instead of clustering a new one.

### Several pages, one brand

`toned import a.html b.html --out <dir>` imports the pages of one site. All
flags, `--route` among them, apply to every page. Each page gets its own folder,
named by its path under the pages' common folder. The common folder's
`index.html` is `home`, and `order/index.html` is `order`. One `brand.ts` and
one `vocabulary.ts` sit at `<dir>`. Each page's styles import `../brand.ts`, and
a relative `--sketch-module` gains one `../`.

The vocabulary is built over every page's values. A colour that two pages
share is one token. The brand's parts merge across the pages. An entry that
two pages declare alike becomes one entry. An entry they declare differently
is a conflict:

- The import made the name of a brand animation, and of a token named after a
  root variable. When two pages differ on one of these, the later page uses the
  name with its page as a suffix (`spin3d-order`).
- The pages wrote the names of states, media queries, contexts, parameters,
  the document layer and served `public/` files. A difference in any of these
  stops the import, and the error lists every difference. A parameter that is
  a list on both pages offers both lists' values.

The top-level `report.json` and `report.md` list each page's counts and every
rename. They also list the sections whose files are identical on several pages
as candidates to share. The import does not merge these sections.

The importer does not run the page. It approximates the cascade within each
part. Where the nesting changes which rule wins, the report adds a note.
Module scripts and external scripts are listed in the report rather than
rewritten. `<template>` content is not imported.
