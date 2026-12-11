import { describe, expect, test } from 'vitest'

import { expandShorthand, SHORTHANDS, shorthandsOf } from './shorthands.ts'

describe('shorthand expansion', () => {
  test.each([
    [
      'transition',
      'opacity 200ms ease',
      {
        transitionProperty: 'opacity',
        transitionDuration: '200ms',
        transitionTimingFunction: 'ease',
        transitionDelay: '0s',
        transitionBehavior: 'normal',
      },
    ],
    [
      'transition',
      'opacity 200ms, transform 1s cubic-bezier(0.2, 0, 0, 1) 50ms',
      {
        transitionProperty: 'opacity, transform',
        transitionDuration: '200ms, 1s',
        transitionTimingFunction: 'ease, cubic-bezier(0.2, 0, 0, 1)',
        transitionDelay: '0s, 50ms',
        transitionBehavior: 'normal, normal',
      },
    ],
    [
      'transition',
      'none',
      {
        transitionProperty: 'none',
        transitionDuration: '0s',
        transitionTimingFunction: 'ease',
        transitionDelay: '0s',
        transitionBehavior: 'normal',
      },
    ],
    ['overflow', 'hidden auto', { overflowX: 'hidden', overflowY: 'auto' }],
    ['overflow', 'clip', { overflowX: 'clip', overflowY: 'clip' }],
    [
      'outline',
      '2px solid red',
      { outlineWidth: '2px', outlineStyle: 'solid', outlineColor: 'red' },
    ],
    [
      'outline',
      'none',
      {
        outlineWidth: 'medium',
        outlineStyle: 'none',
        outlineColor: 'currentcolor',
      },
    ],
    [
      'borderTop',
      '1px dashed #000',
      {
        borderTopWidth: '1px',
        borderTopStyle: 'dashed',
        borderTopColor: '#000',
      },
    ],
    [
      'borderStyle',
      'solid none',
      {
        borderTopStyle: 'solid',
        borderRightStyle: 'none',
        borderBottomStyle: 'solid',
        borderLeftStyle: 'none',
      },
    ],
    [
      'borderRadius',
      '4px 8px / 2px',
      {
        borderTopLeftRadius: '4px 2px',
        borderTopRightRadius: '8px 2px',
        borderBottomRightRadius: '4px 2px',
        borderBottomLeftRadius: '8px 2px',
      },
    ],
    ['gap', 8, { rowGap: 8, columnGap: 8 }],
    [
      'padding',
      '1px 2px 3px',
      {
        paddingTop: '1px',
        paddingRight: '2px',
        paddingBottom: '3px',
        paddingLeft: '2px',
      },
    ],
    ['flex', '1', { flexGrow: '1', flexShrink: '1', flexBasis: '0%' }],
    ['flex', 'none', { flexGrow: '0', flexShrink: '0', flexBasis: 'auto' }],
    [
      'background',
      '#fff',
      {
        backgroundColor: '#fff',
        backgroundImage: 'none',
        backgroundPositionX: '0%',
        backgroundPositionY: '0%',
        backgroundSize: 'auto',
        backgroundRepeat: 'repeat',
        backgroundAttachment: 'scroll',
        backgroundOrigin: 'padding-box',
        backgroundClip: 'border-box',
      },
    ],
    [
      'background',
      'linear-gradient(180deg, #FBF6EF, #EFE4D6)',
      {
        backgroundColor: 'transparent',
        backgroundImage: 'linear-gradient(180deg, #FBF6EF, #EFE4D6)',
        backgroundPositionX: '0%',
        backgroundPositionY: '0%',
        backgroundSize: 'auto',
        backgroundRepeat: 'repeat',
        backgroundAttachment: 'scroll',
        backgroundOrigin: 'padding-box',
        backgroundClip: 'border-box',
      },
    ],
    [
      'background',
      'none',
      {
        backgroundColor: 'transparent',
        backgroundImage: 'none',
        backgroundPositionX: '0%',
        backgroundPositionY: '0%',
        backgroundSize: 'auto',
        backgroundRepeat: 'repeat',
        backgroundAttachment: 'scroll',
        backgroundOrigin: 'padding-box',
        backgroundClip: 'border-box',
      },
    ],
    [
      'background',
      '#fff url(a.png)',
      {
        backgroundColor: '#fff',
        backgroundImage: 'url(a.png)',
        backgroundPositionX: '0%',
        backgroundPositionY: '0%',
        backgroundSize: 'auto',
        backgroundRepeat: 'repeat',
        backgroundAttachment: 'scroll',
        backgroundOrigin: 'padding-box',
        backgroundClip: 'border-box',
      },
    ],
    [
      'background',
      'radial-gradient(closest-side, #fff, #0000 100%) no-repeat',
      {
        backgroundColor: 'transparent',
        backgroundImage: 'radial-gradient(closest-side, #fff, #0000 100%)',
        backgroundPositionX: '0%',
        backgroundPositionY: '0%',
        backgroundSize: 'auto',
        backgroundRepeat: 'no-repeat',
        backgroundAttachment: 'scroll',
        backgroundOrigin: 'padding-box',
        backgroundClip: 'border-box',
      },
    ],
    [
      'background',
      'url(a.png) right 10px / cover repeat-x fixed content-box #eee',
      {
        backgroundColor: '#eee',
        backgroundImage: 'url(a.png)',
        backgroundPositionX: 'right',
        backgroundPositionY: '10px',
        backgroundSize: 'cover',
        backgroundRepeat: 'repeat-x',
        backgroundAttachment: 'fixed',
        backgroundOrigin: 'content-box',
        backgroundClip: 'content-box',
      },
    ],
    [
      'background',
      'url(a.png) center/50% auto no-repeat padding-box content-box',
      {
        backgroundColor: 'transparent',
        backgroundImage: 'url(a.png)',
        backgroundPositionX: 'center',
        backgroundPositionY: 'center',
        backgroundSize: '50% auto',
        backgroundRepeat: 'no-repeat',
        backgroundAttachment: 'scroll',
        backgroundOrigin: 'padding-box',
        backgroundClip: 'content-box',
      },
    ],
    [
      'textDecoration',
      'underline',
      {
        textDecorationLine: 'underline',
        textDecorationStyle: 'solid',
        textDecorationColor: 'currentcolor',
        textDecorationThickness: 'auto',
      },
    ],
    [
      'textDecoration',
      'underline overline wavy 2px red',
      {
        textDecorationLine: 'underline overline',
        textDecorationStyle: 'wavy',
        textDecorationColor: 'red',
        textDecorationThickness: '2px',
      },
    ],
    [
      'textDecoration',
      'none',
      {
        textDecorationLine: 'none',
        textDecorationStyle: 'solid',
        textDecorationColor: 'currentcolor',
        textDecorationThickness: 'auto',
      },
    ],
    [
      'backgroundPosition',
      '74% 52%',
      { backgroundPositionX: '74%', backgroundPositionY: '52%' },
    ],
    [
      'backgroundPosition',
      'top',
      { backgroundPositionX: 'center', backgroundPositionY: 'top' },
    ],
    [
      'backgroundPosition',
      '10px',
      { backgroundPositionX: '10px', backgroundPositionY: 'center' },
    ],
    [
      'backgroundPosition',
      'bottom left',
      { backgroundPositionX: 'left', backgroundPositionY: 'bottom' },
    ],
    [
      'listStyle',
      'none',
      {
        listStyleType: 'none',
        listStylePosition: 'outside',
        listStyleImage: 'none',
      },
    ],
    [
      'listStyle',
      'square inside',
      {
        listStyleType: 'square',
        listStylePosition: 'inside',
        listStyleImage: 'none',
      },
    ],
    ['gridRow', 'span 3', { gridRowStart: 'span 3', gridRowEnd: 'auto' }],
    ['gridColumn', '1 / 3', { gridColumnStart: '1', gridColumnEnd: '3' }],
    ['gridColumn', 'main', { gridColumnStart: 'main', gridColumnEnd: 'main' }],
    [
      'gridArea',
      '1 / 1',
      {
        gridRowStart: '1',
        gridColumnStart: '1',
        gridRowEnd: 'auto',
        gridColumnEnd: 'auto',
      },
    ],
    [
      'gridArea',
      'hero',
      {
        gridRowStart: 'hero',
        gridColumnStart: 'hero',
        gridRowEnd: 'hero',
        gridColumnEnd: 'hero',
      },
    ],
  ])('%s: %s', (field, value, expected) => {
    expect(expandShorthand(field, value)).toEqual(expected)
    // Every longhand produced is one the family table declares.
    for (const longhand of Object.keys(expected))
      expect(shorthandsOf(longhand)).toContain(field)
  })

  test.each([
    ['transition', 'var(--motion)'],
    ['animation', 'fade 200ms ease'],
    ['background', 'url(a.png) right 10px top 5px'],
    ['background', 'url(a.png) / cover'],
    ['background', 'url(a.png) center / cover contain'],
    ['background', 'url(a.png) fixed scroll'],
    ['background', 'var(--surface)'],
    ['background', 'linear-gradient(red, blue), url(a.png)'],
    ['background', 'var(--wash) url(a.png)'],
    ['textDecoration', 'var(--underline)'],
    ['textDecoration', 'underline solid dotted'],
    ['backgroundPosition', 'right 10px top 5px'],
    ['backgroundPosition', '10% 20%, 0 0'],
    ['listStyle', 'var(--marker)'],
    ['gridArea', '1 / 2 / 3 / 4 / 5'],
    ['outline', '2px solid var(--ring)'],
    ['overflow', 'hidden auto scroll'],
  ])('%s: %s cannot be expanded statically', (field, value) => {
    expect(expandShorthand(field, value)).toBeUndefined()
  })

  test('the family table lists only longhands, nested shorthands resolved', () => {
    expect(shorthandsOf('borderTopColor')).toEqual(
      expect.arrayContaining(['border', 'borderTop', 'borderColor']),
    )
    expect(SHORTHANDS['transition']).toContain('transitionProperty')
  })
})
