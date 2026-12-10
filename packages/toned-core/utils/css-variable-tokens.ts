import type { Tokens } from '../types/index.ts'
import { certifyImmutableReference } from './immutable.ts'

/** CSS custom-property references without mutable process-global token state. */
export function cssVariableTokens(): Tokens {
  return certifyImmutableReference(
    new Proxy(Object.freeze(Object.create(null)) as Tokens, {
      get: (_target, key) =>
        typeof key === 'string' ? `var(--${key})` : undefined,
    }),
  )
}
