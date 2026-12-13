/**
 * The import report: every source declaration's outcome, the vocabulary and
 * how far each value moved to reach it, and what was left for a person.
 *
 * @module import/report
 */
import type { Outcome, Vocabulary } from './vocabulary.ts'

export interface DeclarationRecord {
  id: number
  origin: string
  line: number
  selector: string
  atRules: string[]
  property: string
  value: string
  outcome: Outcome
}

export interface Mapping {
  property: string
  value: string
  prop: string
  token: string
  distance?: number
  unit?: string
  count: number
}

export interface Tally {
  reason: string
  count: number
  example: string
}

/** The guarantee 5 targets for a site vocabulary. */
export const TARGETS = {
  colors: 16,
  type: 12,
  radii: 6,
  shadows: 6,
  materials: 4,
  durations: 5,
} as const

export interface Report {
  page: string
  system: string
  counts: {
    declarations: number
    outcomes: number
    token: number
    raw: number
    structural: number
    /** Declarations a brand definition carries, such as an animation's timing. */
    carried: number
  }
  /** How many entries each layer every vocabulary has holds; optional layers are not counted. */
  vocabulary: {
    [K in keyof Vocabulary as undefined extends Vocabulary[K] ? never : K]: number
  }
  targets: typeof TARGETS
  structuralRules: number
  sections: { name: string; file: string; parts: number }[]
  mapping: Mapping[]
  raw: Tally[]
  structural: Tally[]
  /** Media queries with no site key, by the key the brand declares for them. */
  media: Record<string, string>
  scripts: {
    inline: number
    rewritten: number
    unrewritten: { origin: string; line: number; reason: string }[]
  }
  unreadStylesheets: string[]
  notes: string[]
  declarations: DeclarationRecord[]
}

/** Reasons counted, most frequent first, each with its first selector. */
export function tally(
  records: DeclarationRecord[],
  kind: 'raw' | 'structural',
): Tally[] {
  const out = new Map<string, Tally>()
  for (const record of records) {
    if (record.outcome.kind !== kind) continue
    const reason = record.outcome.reason
    const seen = out.get(reason)
    if (seen) seen.count++
    else
      out.set(reason, {
        reason,
        count: 1,
        example: `${record.selector} { ${record.property}: ${record.value} }`,
      })
  }
  return [...out.values()].sort((a, b) => b.count - a.count)
}

/** Each distinct value that became a token, and how far it moved. */
export function mappings(records: DeclarationRecord[]): Mapping[] {
  const out = new Map<string, Mapping>()
  for (const record of records) {
    const { outcome } = record
    if (outcome.kind !== 'token') continue
    const key = `${record.property}|${record.value}|${outcome.prop}|${outcome.token}`
    const seen = out.get(key)
    if (seen) seen.count++
    else
      out.set(key, {
        property: record.property,
        value: record.value,
        prop: outcome.prop,
        token: outcome.token,
        ...(outcome.distance !== undefined
          ? { distance: outcome.distance, unit: outcome.unit }
          : {}),
        count: 1,
      })
  }
  return [...out.values()].sort(
    (a, b) => (b.distance ?? 0) - (a.distance ?? 0) || b.count - a.count,
  )
}

const cell = (text: string | number | undefined) =>
  String(text ?? '')
    .replace(/\|/g, '\\|')
    .replace(/\n/g, ' ')

const table = (head: string[], rows: (string | number | undefined)[][]) =>
  [
    `| ${head.join(' | ')} |`,
    `| ${head.map(() => '---').join(' | ')} |`,
    ...rows.map((row) => `| ${row.map(cell).join(' | ')} |`),
  ].join('\n')

const round = (n: number | undefined) =>
  n === undefined ? '' : String(Math.round(n * 100) / 100)

export function reportMarkdown(report: Report): string {
  const { counts } = report
  const sizes = Object.entries(report.vocabulary).map(([name, size]) => [
    name,
    size,
    report.targets[name as keyof typeof TARGETS] ?? '',
  ])
  return [
    `# Import of ${report.page}`,
    '',
    `System: ${report.system}.`,
    '',
    '## Declarations',
    '',
    `${counts.declarations} declarations in, ${counts.outcomes} outcomes out: ${counts.token} token, ${counts.raw} raw, ${counts.structural} structural. Structural rules: ${report.structuralRules}.`,
    '',
    '## Vocabulary',
    '',
    table(['family', 'tokens', 'target'], sizes),
    '',
    '## Sections',
    '',
    table(
      ['section', 'file', 'parts'],
      report.sections.map((s) => [s.name, s.file, s.parts]),
    ),
    '',
    '## Values to tokens',
    '',
    'Largest move first. Distance is ΔE for colours, px for lengths, ms for durations.',
    '',
    table(
      ['property', 'value', 'prop', 'token', 'distance', 'uses'],
      report.mapping.map((m) => [
        m.property,
        m.value,
        m.prop,
        m.token,
        m.distance === undefined ? '' : `${round(m.distance)} ${m.unit}`,
        m.count,
      ]),
    ),
    '',
    '## Raw, by reason',
    '',
    table(
      ['reason', 'count', 'example'],
      report.raw.map((t) => [t.reason, t.count, t.example]),
    ),
    '',
    '## Structural, by reason',
    '',
    table(
      ['reason', 'count', 'example'],
      report.structural.map((t) => [t.reason, t.count, t.example]),
    ),
    '',
    '## Media the brand declares',
    '',
    ...(Object.keys(report.media).length
      ? Object.entries(report.media).map(
          ([name, query]) => `- \`@${name}\`: \`${query}\``,
        )
      : ['None: every query is a site key.']),
    '',
    '## Scripts',
    '',
    `${report.scripts.inline} inline scripts; ${report.scripts.rewritten} class toggles rewritten as data attributes.`,
    '',
    ...(report.scripts.unrewritten.length
      ? [
          table(
            ['origin', 'line', 'not rewritten'],
            report.scripts.unrewritten.map((u) => [u.origin, u.line, u.reason]),
          ),
        ]
      : ['Every script was rewritten.']),
    '',
    ...(report.unreadStylesheets.length
      ? [
          '## Stylesheets not read',
          '',
          ...report.unreadStylesheets.map((href) => `- ${href}`),
          '',
        ]
      : []),
    ...(report.notes.length
      ? ['## Notes', '', ...report.notes.map((note) => `- ${note}`), '']
      : []),
  ].join('\n')
}
