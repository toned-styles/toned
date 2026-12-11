/**
 * Behaviour contracts: checks a behaviour keeps, run against the kernel on its
 * own clock, without a DOM.
 *
 * `checkBehaviour` reads the declaration for the structural contracts:
 * relations name parts that can be resolved, a roving tab stop sits on a list
 * whose role the keymap covers, and nothing advances a timed behaviour around
 * its holds. `checkIntents` replays intents from a starting state and compares
 * the state each case ends in.
 *
 * @module contracts
 */
import {
  createBehaviour,
  type Behaviour,
  type HoldReason,
  type InstanceOptions,
  type PartSpec,
} from '../kernel.ts'

export type BehaviourContract = 'relation' | 'keyboard' | 'holds' | 'intent'

export interface BehaviourViolation {
  readonly contract: BehaviourContract
  readonly part: string | undefined
  readonly message: string
}

// The roles whose arrow keys the roving keymap implements, and no role for a
// native button in a toolbar or toggle group.
const ROVING_ROLES = new Set<string | undefined>([
  undefined,
  'tab',
  'radio',
  'option',
  'menuitem',
  'menuitemradio',
  'menuitemcheckbox',
  'treeitem',
  'gridcell',
])

const RELATIONS = ['controls', 'labelledBy', 'describedBy'] as const

export function checkBehaviour<
  O extends object,
  S,
  I extends string,
  P extends string,
  H extends HoldReason,
>(behaviour: Behaviour<O, S, I, P, H>): BehaviourViolation[] {
  const violations: BehaviourViolation[] = []
  const parts = behaviour.parts as Readonly<
    Record<string, PartSpec<S, O, I, P>>
  >
  for (const [part, spec] of Object.entries(parts)) {
    const at = `${behaviour.name}.${part}`
    for (const relation of RELATIONS) {
      const target = spec[relation]
      if (target === undefined) continue
      const found = parts[target]
      if (!found)
        violations.push({
          contract: 'relation',
          part,
          message: `${at} ${relation} the part ${target}, which ${behaviour.name} does not have`,
        })
      else if (found.item && !spec.item)
        violations.push({
          contract: 'relation',
          part,
          message: `${at} ${relation} the item part ${target} but is not an item, so it cannot name one`,
        })
    }
    if (spec.focus?.kind === 'roving') {
      if (!spec.item)
        violations.push({
          contract: 'keyboard',
          part,
          message: `${at} has a roving tab stop but is not an item, so there is nothing to rove between`,
        })
      if (!ROVING_ROLES.has(spec.role))
        violations.push({
          contract: 'keyboard',
          part,
          message: `${at} has the role ${spec.role}, whose keys the roving keymap does not cover`,
        })
    }
    const advance = behaviour.advance
    if (advance && (behaviour.holds ?? []).length > 0)
      for (const [event, intent] of Object.entries(spec.on ?? {}))
        if (intent === advance.intent && event !== 'activate')
          violations.push({
            contract: 'holds',
            part,
            message: `${at} maps ${event} to the advance intent outside \`advance.on\`, so a hold does not stop it`,
          })
  }
  violations.push(...checkHeldTime(behaviour))
  return violations
}

// While held for any declared reason, time passing must not change the state.
function checkHeldTime<
  O extends object,
  S,
  I extends string,
  P extends string,
  H extends HoldReason,
>(behaviour: Behaviour<O, S, I, P, H>): BehaviourViolation[] {
  const violations: BehaviourViolation[] = []
  for (const reason of behaviour.holds ?? []) {
    const instance = createBehaviour(behaviour, {
      every: 1000,
    } as unknown as InstanceOptions<O>)
    for (const part of Object.keys(behaviour.parts) as P[])
      if (behaviour.parts[part].item) instance.count(part, 3)
    const before = JSON.stringify(instance.state())
    instance.hold(reason)
    instance.elapse(10_000)
    if (JSON.stringify(instance.state()) !== before)
      violations.push({
        contract: 'holds',
        part: undefined,
        message: `${behaviour.name} changed state while held for ${reason}`,
      })
  }
  return violations
}

export interface IntentCase<O, S, I extends string, P extends string> {
  readonly options?: InstanceOptions<O>
  /** Item counts a host would report before the steps run. */
  readonly counts?: Partial<Record<P, number>>
  /** Each step is an intent and the item it came from. */
  readonly steps: readonly (readonly [I] | readonly [I, number])[]
  /** The fields the state must hold after the last step. */
  readonly expect: Partial<S>
}

export function checkIntents<
  O extends object,
  S,
  I extends string,
  P extends string,
  H extends HoldReason,
>(
  behaviour: Behaviour<O, S, I, P, H>,
  cases: readonly IntentCase<O, S, I, P>[],
): BehaviourViolation[] {
  const violations: BehaviourViolation[] = []
  cases.forEach((check, index) => {
    const instance = createBehaviour(behaviour, check.options)
    for (const [part, count] of Object.entries(check.counts ?? {}))
      instance.count(part as P, count as number)
    for (const [intent, item] of check.steps) instance.dispatch(intent, item)
    const state = instance.state() as Record<string, unknown>
    const got: Record<string, unknown> = {}
    for (const key of Object.keys(check.expect)) got[key] = state[key]
    if (JSON.stringify(got) !== JSON.stringify(check.expect))
      violations.push({
        contract: 'intent',
        part: undefined,
        message: `${behaviour.name} case ${index}: expected ${JSON.stringify(check.expect)}, got ${JSON.stringify(got)}`,
      })
  })
  return violations
}
