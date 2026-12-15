import type { Properties } from 'csstype'

import type {
  LogicalLength,
  PortableColor,
  ThemeReference,
} from '../core/values.ts'
import type { Platform } from './config.ts'
import type { TonedError } from './errors.ts'
import type { ElementType } from './tokens.ts'

type Dimension = number | `${number}%`

export interface PortableInlineStyle {
  // Layout (Yoga ∩ CSS flexbox)
  alignContent?:
    | 'flex-start'
    | 'flex-end'
    | 'center'
    | 'stretch'
    | 'space-between'
    | 'space-around'
  alignItems?: 'flex-start' | 'flex-end' | 'center' | 'stretch' | 'baseline'
  alignSelf?:
    | 'auto'
    | 'flex-start'
    | 'flex-end'
    | 'center'
    | 'stretch'
    | 'baseline'
  aspectRatio?: number
  bottom?: Dimension
  columnGap?: number
  display?: 'flex' | 'none'
  // Use flexGrow/flexShrink/flexBasis: numeric shorthand semantics differ.
  flexBasis?: Dimension | 'auto'
  flexDirection?: 'row' | 'row-reverse' | 'column' | 'column-reverse'
  flexGrow?: number
  flexShrink?: number
  flexWrap?: 'wrap' | 'nowrap' | 'wrap-reverse'
  gap?: number
  height?: Dimension | 'auto'
  justifyContent?:
    | 'flex-start'
    | 'flex-end'
    | 'center'
    | 'space-between'
    | 'space-around'
    | 'space-evenly'
  left?: Dimension
  margin?: Dimension | 'auto'
  marginBottom?: Dimension | 'auto'
  marginLeft?: Dimension | 'auto'
  marginRight?: Dimension | 'auto'
  marginTop?: Dimension | 'auto'
  maxHeight?: Dimension
  maxWidth?: Dimension
  minHeight?: Dimension
  minWidth?: Dimension
  overflow?: 'visible' | 'hidden'
  // Logical layout is resolved against the system's immutable layout contract.
  paddingInline?: Dimension
  paddingInlineStart?: Dimension
  paddingInlineEnd?: Dimension
  paddingBlock?: Dimension
  paddingBlockStart?: Dimension
  paddingBlockEnd?: Dimension
  marginInline?: Dimension | 'auto'
  marginInlineStart?: Dimension | 'auto'
  marginInlineEnd?: Dimension | 'auto'
  marginBlock?: Dimension | 'auto'
  marginBlockStart?: Dimension | 'auto'
  marginBlockEnd?: Dimension | 'auto'
  insetInline?: Dimension
  insetInlineStart?: Dimension
  insetInlineEnd?: Dimension
  insetBlock?: Dimension
  insetBlockStart?: Dimension
  insetBlockEnd?: Dimension
  inlineSize?: Dimension | 'auto'
  blockSize?: Dimension | 'auto'
  minInlineSize?: Dimension
  minBlockSize?: Dimension
  maxInlineSize?: Dimension
  maxBlockSize?: Dimension
  padding?: Dimension
  paddingBottom?: Dimension
  paddingLeft?: Dimension
  paddingRight?: Dimension
  paddingTop?: Dimension
  position?: 'absolute' | 'relative'
  right?: Dimension
  rowGap?: number
  top?: Dimension
  width?: Dimension | 'auto'
  zIndex?: number

  // Paint (colour strings resolve on both; gradients and images do not)
  backgroundColor?: string
  borderBottomColor?: string
  borderBottomLeftRadius?: number
  borderBottomRightRadius?: number
  borderBottomWidth?: number
  borderColor?: string
  borderLeftColor?: string
  borderLeftWidth?: number
  borderRadius?: number
  borderRightColor?: string
  borderRightWidth?: number
  borderStyle?: 'solid' | 'dotted' | 'dashed'
  borderTopColor?: string
  borderTopLeftRadius?: number
  borderTopRightRadius?: number
  borderTopWidth?: number
  borderWidth?: number
  opacity?: number

  // Text (valid on Text/TextInput natively; harmless inheritance on web)
  color?: string
  fontFamily?: string
  fontSize?: number
  fontStyle?: 'normal' | 'italic'
  fontWeight?:
    | 'normal'
    | 'bold'
    | '100'
    | '200'
    | '300'
    | '400'
    | '500'
    | '600'
    | '700'
    | '800'
    | '900'
  letterSpacing?: number
  // lineHeight is intentionally platform-specific (CSS ratio vs native dp).
  textAlign?: 'left' | 'right' | 'center' | 'justify'
  textDecorationLine?:
    | 'none'
    | 'underline'
    | 'line-through'
    | 'underline line-through'
  textTransform?: 'none' | 'uppercase' | 'lowercase' | 'capitalize'

  // Written once as CSS text: the web uses it as CSS, the native backend reads it once into
  // React Native's operations and shadow layers (backends/native-css.ts), px lengths only.
  transform?: string
  boxShadow?: string

  // Motion: a part's system animation holds its frame while paused, as CSS
  // animation-play-state does; the native player reads it the same way.
  animationPlayState?: 'running' | 'paused'
}

/** Portable resolver outputs: fields and value domains are explicit, including
 * serializable authoring values before backend-specific lowering. */
type LengthField =
  | 'width'
  | 'height'
  | 'minWidth'
  | 'minHeight'
  | 'maxWidth'
  | 'maxHeight'
  | 'inlineSize'
  | 'blockSize'
  | 'minInlineSize'
  | 'minBlockSize'
  | 'maxInlineSize'
  | 'maxBlockSize'
  | 'top'
  | 'right'
  | 'bottom'
  | 'left'
  | 'flexBasis'
  | 'gap'
  | 'rowGap'
  | 'columnGap'
  | 'fontSize'
  | 'letterSpacing'
  | `padding${string}`
  | `margin${string}`
  | `inset${string}`
  | `border${string}Width`
  | 'borderWidth'
  | `border${string}Radius`
  | 'borderRadius'
type TokenFieldValue<K extends keyof PortableInlineStyle> =
  | PortableInlineStyle[K]
  | (K extends LengthField
      ? `${number}%` extends NonNullable<PortableInlineStyle[K]>
        ? LogicalLength
        : LogicalLength & { unit: 'dp' }
      : never)
  | (K extends 'color' | `${string}Color` ? PortableColor : never)
export type PortableTokenStyle = {
  [K in keyof PortableInlineStyle]?:
    | TokenFieldValue<K>
    | ThemeReference<NonNullable<TokenFieldValue<K>>>
}

type TextKeys =
  | 'color'
  | 'fontFamily'
  | 'fontSize'
  | 'fontStyle'
  | 'fontWeight'
  | 'letterSpacing'
  | 'lineHeight'
  | 'textAlign'
  | 'textDecorationLine'
  | 'textTransform'
/** A shape part's paint: SVG presentation properties, read from a shape's style by
 * react-native-svg and applied as CSS to an SVG element on the web. */
export type ShapePaint = {
  fill?: string
  fillOpacity?: number
  fillRule?: 'nonzero' | 'evenodd'
  stroke?: string
  strokeWidth?: number
  strokeOpacity?: number
  strokeDasharray?: string | readonly number[]
  strokeDashoffset?: number
  strokeLinecap?: 'butt' | 'round' | 'square'
  strokeLinejoin?: 'miter' | 'round' | 'bevel'
  strokeMiterlimit?: number
}
type ForKind<T, Kind> = Kind extends 'text'
  ? T
  : Kind extends 'shape'
    ? Omit<T, TextKeys | keyof ShapePaint> & {
        [K in TextKeys]?: never
      } & ShapePaint
    : Omit<T, TextKeys> & { [K in TextKeys]?: never }
export type WebInlineStyle = Properties<number | string> & {
  [K in `--${string}`]?: string | number
}
/** React Native's shadow layer, which may be inset. */
type NativeShadowLayer = {
  offsetX: number
  offsetY: number
  blurRadius?: number
  spreadDistance?: number
  color?: string
  inset?: boolean
}
type NativeTransformOperation =
  | { perspective: number }
  | { scale: number }
  | { scaleX: number }
  | { scaleY: number }
  | { translateX: number }
  | { translateY: number }
  | { rotate: `${number}deg` | `${number}rad` }
  | { rotateX: `${number}deg` | `${number}rad` }
  | { rotateY: `${number}deg` | `${number}rad` }
  | { rotateZ: `${number}deg` | `${number}rad` }
  | { skewX: `${number}deg` | `${number}rad` }
  | { skewY: `${number}deg` | `${number}rad` }
  | { matrix: readonly number[] }
export type NativeInlineStyle<Kind> = ForKind<
  Omit<PortableInlineStyle, 'textAlign' | 'transform' | 'boxShadow'>,
  Kind
> & {
  flex?: number
  paddingHorizontal?: number
  paddingVertical?: number
  marginHorizontal?: number
  marginVertical?: number
  elevation?: number
  shadowColor?: string
  shadowOffset?: { width: number; height: number }
  shadowOpacity?: number
  shadowRadius?: number
  transform?: readonly NativeTransformOperation[] | string
  boxShadow?: readonly NativeShadowLayer[] | string
} & (Kind extends 'text'
    ? {
        textAlign?: 'auto' | 'left' | 'right' | 'center' | 'justify'
        lineHeight?: number
        includeFontPadding?: boolean
        textAlignVertical?: 'auto' | 'top' | 'bottom' | 'center'
      }
    : {}) &
  (Kind extends 'image'
    ? {
        resizeMode?: 'cover' | 'contain' | 'stretch' | 'repeat' | 'center'
        tintColor?: string
      }
    : {})
/**
 * CSS variables outside a web block, rejected with a message. Being an index
 * signature, it also keeps the portable and native shapes from being WEAK
 * types (all-optional, no index): a `$style` written with only web-only
 * properties (`{ cursor: 'pointer' }`) would otherwise fail the stylesheet's
 * constraint outright and report an excess property instead of the
 * validation's message naming `'@platform web'`.
 */
type WebOnlyVariables = {
  [
    K in `--${string}`
  ]?: TonedError<"CSS variables are web-only: put them under '@platform web': { $style: { … } }">
}

/** The portable escape is always checked, independently of the active host.
 * Host gates widen property/value vocabulary without losing the part kind. */
export type PlatformStyle<
  Kind extends ElementType | undefined,
  Host extends Platform | undefined,
> = Host extends 'web'
  ? Kind extends undefined
    ? WebInlineStyle
    : ForKind<WebInlineStyle, Kind>
  : Host extends 'native'
    ? NativeInlineStyle<Kind> & WebOnlyVariables
    : ForKind<PortableInlineStyle, Kind> & WebOnlyVariables
