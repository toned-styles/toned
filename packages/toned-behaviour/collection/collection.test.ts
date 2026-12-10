import { describe, expect, test } from 'vitest'

import { moveIndex, rovingStop, stepFor } from './collection.ts'
import { foldText } from './match.ts'
import { toggledKeys } from './selection.ts'
import { createTypeahead } from './typeahead.ts'

describe('stepFor', () => {
  test('a horizontal list takes Left/Right and Home/End, not Up/Down', () => {
    expect(stepFor('ArrowRight', 'horizontal', false)).toBe(1)
    expect(stepFor('ArrowLeft', 'horizontal', false)).toBe(-1)
    expect(stepFor('ArrowDown', 'horizontal', false)).toBeUndefined()
    expect(stepFor('Home', 'horizontal', false)).toBe('first')
    expect(stepFor('End', 'horizontal', false)).toBe('last')
  })

  test('right to left swaps Left and Right', () => {
    expect(stepFor('ArrowLeft', 'horizontal', true)).toBe(1)
    expect(stepFor('ArrowRight', 'horizontal', true)).toBe(-1)
  })

  test('a vertical list takes Up/Down only', () => {
    expect(stepFor('ArrowDown', 'vertical', false)).toBe(1)
    expect(stepFor('ArrowUp', 'vertical', false)).toBe(-1)
    expect(stepFor('ArrowRight', 'vertical', false)).toBeUndefined()
  })

  test('"both" takes every arrow, Down and the inline end forward', () => {
    expect(stepFor('ArrowDown', 'both', false)).toBe(1)
    expect(stepFor('ArrowRight', 'both', false)).toBe(1)
    expect(stepFor('ArrowUp', 'both', false)).toBe(-1)
    expect(stepFor('ArrowLeft', 'both', false)).toBe(-1)
    expect(stepFor('Home', 'both', false)).toBe('first')
    expect(stepFor('a', 'both', false)).toBeUndefined()
  })
})

describe('moveIndex', () => {
  test('wraps when looping, stops at the ends otherwise', () => {
    expect(moveIndex(2, 1, 3, true)).toBe(0)
    expect(moveIndex(0, -1, 3, true)).toBe(2)
    expect(moveIndex(2, 1, 3, false)).toBe(2)
    expect(moveIndex(0, -1, 3, false)).toBe(0)
    expect(moveIndex(1, 'first', 3, false)).toBe(0)
    expect(moveIndex(1, 'last', 3, false)).toBe(2)
  })
})

const item = (
  key: string,
  extra: Partial<{ disabled: boolean; preferred: boolean }> = {},
) => ({
  key,
  disabled: false,
  focusable: true,
  preferred: false,
  ...extra,
})

describe('rovingStop', () => {
  test('the remembered item, then the preferred enabled one, then the first enabled one', () => {
    const items = [
      item('a', { disabled: true }),
      item('b'),
      item('c', { preferred: true }),
    ]
    expect(rovingStop(items, 'b')).toBe('b')
    expect(rovingStop(items)).toBe('c')
    expect(rovingStop([item('a', { disabled: true }), item('b')])).toBe('b')
  })

  test('a remembered key that left the group is ignored', () => {
    expect(
      rovingStop([item('a'), item('b', { preferred: true })], 'gone'),
    ).toBe('b')
  })

  test('a disabled preferred item does not take the stop', () => {
    expect(
      rovingStop([item('a'), item('b', { disabled: true, preferred: true })]),
    ).toBe('a')
  })

  test('nothing to stop on is null', () => {
    expect(rovingStop([])).toBeNull()
  })
})

describe('createTypeahead', () => {
  const labels = ['Apple', 'Banana', 'Blueberry', 'Cherry', 'Éclair']

  test('a character finds the next label starting with it, after the current one', () => {
    const search = createTypeahead()
    expect(search('b', labels, 0)).toBe(1)
    search.reset()
    expect(search('b', labels, 1)).toBe(2)
  })

  test('typed characters build a query', () => {
    const search = createTypeahead()
    expect(search('b', labels, 0)).toBe(1)
    expect(search('l', labels, 1)).toBe(2)
  })

  test('repeating a character steps through the labels that start with it', () => {
    const search = createTypeahead()
    expect(search('b', labels, -1)).toBe(1)
    expect(search('b', labels, 1)).toBe(2)
    expect(search('b', labels, 2)).toBe(1)
  })

  test('accents fold: "e" finds "Éclair"', () => {
    expect(createTypeahead()('e', labels, 0)).toBe(4)
  })

  test('Space before a query is not a search', () => {
    const search = createTypeahead()
    expect(search(' ', labels, 0)).toBe(-1)
    expect(search.active()).toBe(false)
  })

  test('no match is -1', () => {
    expect(createTypeahead()('z', labels, 0)).toBe(-1)
  })
})

describe('foldText', () => {
  test('case and accents fold, length is kept', () => {
    expect(foldText('Łódź')).toBe('lodz')
    expect(foldText('ABC')).toBe('abc')
  })
})

describe('selection', () => {
  test('toggledKeys adds a missing key and removes a present one', () => {
    expect(toggledKeys(['a'], 'b')).toEqual(['a', 'b'])
    expect(toggledKeys(['a', 'b'], 'a')).toEqual(['b'])
  })
})
