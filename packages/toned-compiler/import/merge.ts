import type { ContextPlan } from './selector.ts'

export interface SectionPlans {
  states: Record<string, string>
  media: Record<string, string>
  contexts: Record<string, ContextPlan>
}

/** Where two parts differ: `in one section and … in another`, or by name. */
const differ = (
  labels: readonly string[] | undefined,
  first: number,
  second: number,
) =>
  labels
    ? ([` on ${labels[first]}`, ` on ${labels[second]}`] as const)
    : ([' in one section', ' in another'] as const)

function mergeNamed(
  kind: string,
  parts: readonly Record<string, string>[],
  labels?: readonly string[],
): Record<string, string> {
  const out: Record<string, string> = {}
  const from = new Map<string, number>()
  parts.forEach((part, index) => {
    for (const [name, value] of Object.entries(part)) {
      if (name in out && out[name] !== value) {
        const [one, other] = differ(labels, from.get(name)!, index)
        throw new Error(
          `${kind} ${name} is ${out[name]}${one} and ${value}${other}`,
        )
      }
      if (!from.has(name)) from.set(name, index)
      out[name] = value
    }
  })
  return out
}

/**
 * The brand's states, media and contexts across a page's sections, or across
 * a site's pages. A context two declare offers the states of both; a name
 * that means one thing in one and another elsewhere is refused, never
 * last-wins. With `labels`, the refusal names the two that differ.
 */
export function mergeSectionPlans(
  sections: readonly SectionPlans[],
  labels?: readonly string[],
): SectionPlans {
  const contexts: Record<string, ContextPlan> = {}
  const from = new Map<string, number>()
  sections.forEach((section, index) => {
    for (const [name, plan] of Object.entries(section.contexts)) {
      const known = contexts[name]
      if (!known) {
        from.set(name, index)
        contexts[name] = {
          ...plan,
          ...(plan.states ? { states: [...plan.states] } : {}),
          ...(plan.values ? { values: [...plan.values] } : {}),
        }
        continue
      }
      for (const field of ['root', 'match', 'providers'] as const)
        if (known[field] !== plan[field]) {
          const [one, other] = differ(labels, from.get(name)!, index)
          throw new Error(
            `context ${name} has ${field} ${String(known[field])}${one} and ${String(plan[field])}${other}`,
          )
        }
      const states = [...(known.states ?? [])]
      for (const state of plan.states ?? [])
        if (!states.includes(state)) states.push(state)
      if (states.length) known.states = states
      const values = [...(known.values ?? [])]
      for (const value of plan.values ?? [])
        if (!values.includes(value)) values.push(value)
      if (values.length) known.values = values
    }
  })
  return {
    states: mergeNamed(
      'state',
      sections.map((s) => s.states),
      labels,
    ),
    media: mergeNamed(
      'media',
      sections.map((s) => s.media),
      labels,
    ),
    contexts,
  }
}
