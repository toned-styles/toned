import type { ReactElement } from 'react'

type Bag = { className?: string; style?: Readonly<Record<string, unknown>> }

/**
 * `<BuiltParts>` for a given `useStyles`: the client one, or the Server
 * Component one.
 */
export const builtParts =
  (useStyles: (sheet: never) => unknown) =>
  <T,>({
    sheet,
    parts,
  }: {
    sheet: T
    /** Each name a script writes, with the part it stands for. */
    parts: Readonly<Record<string, string>>
  }): ReactElement => {
    const bags = useStyles(sheet as never) as Record<string, Bag>
    const classes: Record<string, string> = {}
    for (const [name, part] of Object.entries(parts)) {
      const bag = bags[part]
      if (!bag)
        throw new Error(`[toned] BuiltParts: the sheet has no part ${part}`)
      if (bag.style && Object.keys(bag.style).length)
        throw new Error(
          `[toned] BuiltParts: ${part} would render an inline style, and a script writes only a class. Bind the renderer to the manifest of a subset build that holds this sheet.`,
        )
      classes[name] = bag.className ?? ''
    }
    return (
      <script
        type="application/json"
        data-toned-built=""
        // JSON in a script element: `<` is escaped, so no `</script>` closes it.
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(classes).replace(/</g, '\\u003c'),
        }}
      />
    )
  }
