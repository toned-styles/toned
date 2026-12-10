import type { ContextPlan } from './selector.ts'

interface SectionPlans {
  states: Record<string, string>
  media: Record<string, string>
  contexts: Record<string, ContextPlan>
}

function mergeNamed(
  kind: string,
  parts: readonly Record<string, string>[],
): Record<string, string> {
  const out: Record<string, string> = {}
  for (const part of parts)
    for (const [name, value] of Object.entries(part)) {
      if (name in out && out[name] !== value)
        throw new Error(
          `${kind} ${name} is ${out[name]} in one section and ${value} in another`,
        )
      out[name] = value
    }
  return out
}

/**
 * The brand's states, media and contexts across a page's sections. A context
 * two sections declare offers the states of both; a name that means one thing
 * in one section and another elsewhere is refused, never last-wins.
 */
export function mergeSectionPlans(
  sections: readonly SectionPlans[],
): SectionPlans {
  const contexts: Record<string, ContextPlan> = {}
  for (const section of sections)
    for (const [name, plan] of Object.entries(section.contexts)) {
      const known = contexts[name]
      if (!known) {
        contexts[name] = {
          ...plan,
          ...(plan.states ? { states: [...plan.states] } : {}),
        }
        continue
      }
      for (const field of ['root', 'match'] as const)
        if (known[field] !== plan[field])
          throw new Error(
            `context ${name} has ${field} ${String(known[field])} in one section and ${String(plan[field])} in another`,
          )
      const states = [...(known.states ?? [])]
      for (const state of plan.states ?? [])
        if (!states.includes(state)) states.push(state)
      if (states.length) known.states = states
    }
  return {
    states: mergeNamed(
      'state',
      sections.map((s) => s.states),
    ),
    media: mergeNamed(
      'media',
      sections.map((s) => s.media),
    ),
    contexts,
  }
}
