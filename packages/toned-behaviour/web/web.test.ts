// @vitest-environment happy-dom
import { createTestClock } from '@toned/core/motion'
import { afterEach, describe, expect, test } from 'vitest'

import { carousel, disclosure, reveal, tabs } from '../families/index.ts'
import { defineBehaviour } from '../kernel.ts'
import { attach } from './index.ts'

afterEach(() => {
  document.body.innerHTML = ''
})

const mount = (html: string): HTMLElement => {
  document.body.innerHTML = html
  const root = document.body.firstElementChild
  if (!(root instanceof HTMLElement)) throw new Error('no root')
  return root
}

const parts = (root: Element, part: string) => [
  ...root.querySelectorAll<HTMLElement>(`[data-part="${part}"]`),
]

const key = (element: Element, name: string) =>
  element.dispatchEvent(
    new KeyboardEvent('keydown', { key: name, bubbles: true }),
  )

const tabsMarkup = `
  <div id="t">
    <div data-part="tabs.List">
      <button data-part="tabs.Tab">One</button>
      <button data-part="tabs.Tab">Two</button>
      <button data-part="tabs.Tab">Three</button>
    </div>
    <section data-part="tabs.Panel">1</section>
    <section data-part="tabs.Panel">2</section>
    <section data-part="tabs.Panel">3</section>
  </div>`

describe('attach', () => {
  test('writes the starting state over server markup that shows everything', () => {
    const root = mount(tabsMarkup)
    attach(tabs, root)
    const [one, two] = parts(root, 'tabs.Tab')
    const panels = parts(root, 'tabs.Panel')
    expect(parts(root, 'tabs.List')[0]?.getAttribute('role')).toBe('tablist')
    expect(one?.getAttribute('aria-selected')).toBe('true')
    expect(one?.getAttribute('aria-controls')).toBe('t-Panel-0')
    expect(one?.getAttribute('tabindex')).toBe('0')
    expect(two?.getAttribute('tabindex')).toBe('-1')
    expect(panels.map((panel) => panel.hidden)).toEqual([false, true, true])
    expect(panels[1]?.getAttribute('aria-labelledby')).toBe('t-Tab-1')
  })

  test('a click activates the item it lands in', () => {
    const root = mount(tabsMarkup)
    attach(tabs, root)
    parts(root, 'tabs.Tab')[2]?.click()
    expect(parts(root, 'tabs.Panel').map((panel) => panel.hidden)).toEqual([
      true,
      true,
      false,
    ])
    expect(parts(root, 'tabs.Tab')[2]?.hasAttribute('data-current')).toBe(true)
  })

  test('arrows move the tab stop and focus, wrapping, and selection follows focus', () => {
    const root = mount(tabsMarkup)
    attach(tabs, root)
    const all = parts(root, 'tabs.Tab')
    all[0]?.focus()
    key(all[0] as HTMLElement, 'ArrowLeft')
    expect(document.activeElement).toBe(all[2])
    expect(all[2]?.getAttribute('tabindex')).toBe('0')
    expect(all[0]?.getAttribute('tabindex')).toBe('-1')
    expect(parts(root, 'tabs.Panel')[2]?.hidden).toBe(false)
    key(all[2] as HTMLElement, 'Home')
    expect(document.activeElement).toBe(all[0])
  })

  test('removes attributes a later state no longer writes', () => {
    const root = mount(`
      <div id="d">
        <button data-part="disclosure.Trigger">More</button>
        <div data-part="disclosure.Panel">Text</div>
      </div>`)
    attach(disclosure, root, { open: true })
    const [panel] = parts(root, 'disclosure.Panel')
    expect(panel?.hasAttribute('data-open')).toBe(true)
    parts(root, 'disclosure.Trigger')[0]?.click()
    expect(panel?.hasAttribute('data-open')).toBe(false)
    expect(panel?.hidden).toBe(true)
  })

  test('detach releases every listener', () => {
    const root = mount(tabsMarkup)
    const bound = attach(tabs, root)
    bound.detach()
    parts(root, 'tabs.Tab')[1]?.click()
    expect(parts(root, 'tabs.Panel')[1]?.hidden).toBe(true)
  })

  test('only binds parts of its own name, not a nested behaviour of the same name', () => {
    const root = mount(`
      <div id="outer">
        <button data-part="disclosure.Trigger">Outer</button>
        <div data-part="disclosure.Panel">
          <div data-behaviour="disclosure" id="inner">
            <button data-part="disclosure.Trigger">Inner</button>
            <div data-part="disclosure.Panel">Inner text</div>
          </div>
        </div>
      </div>`)
    attach(disclosure, root)
    const inner = root.querySelector('#inner') as HTMLElement
    expect(parts(inner, 'disclosure.Panel')[0]?.hidden).toBe(false)
    expect(parts(root, 'disclosure.Panel')[0]?.hidden).toBe(true)
  })
})

const carouselMarkup = `
  <div id="c" data-part="carousel.Root">
    <img data-part="carousel.Slide" alt="">
    <img data-part="carousel.Slide" alt="">
    <img data-part="carousel.Slide" alt="">
    <button data-part="carousel.Dot"><i></i></button>
    <button data-part="carousel.Dot"><i></i></button>
    <button data-part="carousel.Dot"><i></i></button>
  </div>`

const fill = (dot: Element | undefined) =>
  dot
    ?.querySelector('i')
    ?.dispatchEvent(new Event('animationend', { bubbles: true }))

const index = (root: Element) =>
  parts(root, 'carousel.Slide').findIndex((slide) =>
    slide.hasAttribute('data-current'),
  )

describe('timed behaviours', () => {
  test('the current dot ending its fill advances the slides; another dot does not', () => {
    const root = mount(carouselMarkup)
    attach(carousel, root)
    const dots = parts(root, 'carousel.Dot')
    fill(dots[1])
    expect(index(root)).toBe(0)
    fill(dots[0])
    expect(index(root)).toBe(1)
    expect(parts(root, 'carousel.Slide')[0]?.hasAttribute('data-was')).toBe(
      true,
    )
    expect(dots[0]?.hasAttribute('data-done')).toBe(true)
  })

  test('hover, focus and a hidden page hold it, and the root says so', () => {
    const root = mount(carouselMarkup)
    attach(carousel, root)
    const dots = parts(root, 'carousel.Dot')
    root.dispatchEvent(new Event('pointerenter'))
    expect(root.hasAttribute('data-held')).toBe(true)
    fill(dots[0])
    expect(index(root)).toBe(0)
    root.dispatchEvent(new Event('pointerleave'))
    expect(root.hasAttribute('data-held')).toBe(false)

    dots[2]?.focus()
    expect(root.hasAttribute('data-held')).toBe(true)
    dots[2]?.blur()
    expect(root.hasAttribute('data-held')).toBe(false)

    Object.defineProperty(document, 'hidden', {
      configurable: true,
      value: true,
    })
    document.dispatchEvent(new Event('visibilitychange'))
    expect(root.hasAttribute('data-held')).toBe(true)
    Object.defineProperty(document, 'hidden', {
      configurable: true,
      value: false,
    })
    document.dispatchEvent(new Event('visibilitychange'))
    expect(root.hasAttribute('data-held')).toBe(false)
  })

  test('off screen holds it', () => {
    const io = fakeIntersection()
    const root = mount(carouselMarkup)
    attach(carousel, root, {}, { IntersectionObserver: io.Observer })
    io.report(root, false)
    expect(root.hasAttribute('data-held')).toBe(true)
    io.report(root, true)
    expect(root.hasAttribute('data-held')).toBe(false)
  })

  test('a clock period advances on the motion clock and stops when detached', () => {
    const clock = createTestClock()
    const root = mount(carouselMarkup)
    const bound = attach(carousel, root, { every: 1000 }, { clock })
    clock.advance(1000)
    expect(index(root)).toBe(1)
    root.dispatchEvent(new Event('pointerenter'))
    expect(clock.pending).toBe(0)
    root.dispatchEvent(new Event('pointerleave'))
    expect(clock.pending).toBe(1)
    bound.detach()
    clock.advance(5000)
    expect(index(root)).toBe(1)
    expect(clock.pending).toBe(0)
  })
})

describe('reveal', () => {
  test('marks each part in as it first intersects, then stops watching it', () => {
    const io = fakeIntersection()
    const root = mount(`
      <main>
        <h2 data-part="reveal.Item">A</h2>
        <p data-part="reveal.Item">B</p>
      </main>`)
    attach(reveal, root, {}, { IntersectionObserver: io.Observer })
    const items = parts(root, 'reveal.Item')
    io.report(items[1] as Element, false)
    expect(items[1]?.hasAttribute('data-in')).toBe(false)
    io.report(items[1] as Element, true)
    expect(items.map((item) => item.hasAttribute('data-in'))).toEqual([
      false,
      true,
    ])
    expect(io.watching(items[1] as Element)).toBe(false)
    expect(io.watching(items[0] as Element)).toBe(true)
  })

  test('without IntersectionObserver every part is in, so nothing stays hidden', () => {
    const root = mount(`<main><h2 data-part="reveal.Item">A</h2></main>`)
    attach(reveal, root, {}, { IntersectionObserver: null })
    expect(parts(root, 'reveal.Item')[0]?.hasAttribute('data-in')).toBe(true)
  })
})

function fakeIntersection() {
  const observers = new Set<FakeObserver>()
  class FakeObserver {
    readonly targets = new Set<Element>()
    readonly callback: IntersectionObserverCallback
    readonly init?: IntersectionObserverInit
    constructor(
      callback: IntersectionObserverCallback,
      init?: IntersectionObserverInit,
    ) {
      this.callback = callback
      this.init = init
      observers.add(this)
    }
    observe(target: Element) {
      this.targets.add(target)
    }
    unobserve(target: Element) {
      this.targets.delete(target)
    }
    disconnect() {
      this.targets.clear()
      observers.delete(this)
    }
  }
  return {
    Observer: FakeObserver as unknown as typeof IntersectionObserver,
    report(target: Element, isIntersecting: boolean) {
      for (const observer of observers)
        if (observer.targets.has(target))
          observer.callback(
            [{ target, isIntersecting } as IntersectionObserverEntry],
            observer as unknown as IntersectionObserver,
          )
    },
    options: (target: Element) =>
      [...observers].find((observer) => observer.targets.has(target))?.init,
    watching: (target: Element) =>
      [...observers].some((observer) => observer.targets.has(target)),
  }
}

describe('b9 slideshow needs', () => {
  const slideshow = defineBehaviour({
    ...carousel,
    name: 'show',
    parts: {
      ...carousel.parts,
      Ui: { holds: ['hover', 'focus'] },
      Frame: {
        holds: ['offscreen'],
        states: (_state, _item, _options, status) => ({ held: status.held }),
        on: { 'swipe-left': 'next', 'swipe-right': 'prev' },
      },
    },
    holds: ['hover', 'focus', 'hidden', 'offscreen'],
  })
  const markup = `
    <section id="hero">
      <div data-part="show.Frame">
        <img data-part="show.Slide" alt=""><img data-part="show.Slide" alt="">
      </div>
      <div data-part="show.Ui"><a href="#">Card</a></div>
      <nav><button data-part="show.Dot"><i></i></button><button data-part="show.Dot"><i></i></button></nav>
    </section>`
  const current = (root: Element) =>
    parts(root, 'show.Slide').findIndex((slide) =>
      slide.hasAttribute('data-current'),
    )

  test('hover and focus hold from their source part, not the root', () => {
    const root = mount(markup)
    attach(slideshow, root, {}, { IntersectionObserver: null })
    const [frame] = parts(root, 'show.Frame')
    root.dispatchEvent(new Event('pointerenter'))
    expect(frame?.hasAttribute('data-held')).toBe(false)
    parts(root, 'show.Ui')[0]?.dispatchEvent(new Event('pointerenter'))
    expect(frame?.hasAttribute('data-held')).toBe(true)
  })

  test('off screen watches its source part with the given threshold', () => {
    const io = fakeIntersection()
    const root = mount(markup)
    attach(
      slideshow,
      root,
      {},
      {
        IntersectionObserver: io.Observer,
        offscreen: { threshold: 0.2 },
      },
    )
    const [frame] = parts(root, 'show.Frame')
    expect(io.watching(root)).toBe(false)
    expect(io.options(frame as Element)).toEqual({ threshold: 0.2 })
    io.report(frame as Element, false)
    expect(frame?.hasAttribute('data-held')).toBe(true)
  })

  test('a horizontal swipe on a part moves the slides', () => {
    const root = mount(markup)
    attach(slideshow, root, {}, { IntersectionObserver: null })
    const [frame] = parts(root, 'show.Frame')
    swipe(frame as Element, 200, 120)
    expect(current(root)).toBe(1)
    swipe(frame as Element, 100, 300)
    expect(current(root)).toBe(0)
    swipe(frame as Element, 200, 190)
    expect(current(root)).toBe(0)
  })

  test('touch listeners are passive, so a swipe never delays a scroll', () => {
    const root = mount(markup)
    const added: [string, unknown][] = []
    const real = root.addEventListener.bind(root)
    root.addEventListener = ((
      type: string,
      handler: EventListener,
      options?: unknown,
    ) => {
      added.push([type, options])
      real(type, handler, options as AddEventListenerOptions)
    }) as typeof root.addEventListener
    attach(slideshow, root, {}, { IntersectionObserver: null })
    const touches = added.filter(([type]) => type.startsWith('touch'))
    expect(touches.map(([type]) => type).sort()).toEqual([
      'touchend',
      'touchstart',
    ])
    for (const [, options] of touches)
      expect(options).toMatchObject({ passive: true })
  })

  test('reveal shows every part at once under reduced motion', () => {
    const io = fakeIntersection()
    const root = mount(`<main><h2 data-part="reveal.Item">A</h2></main>`)
    attach(
      reveal,
      root,
      {},
      {
        IntersectionObserver: io.Observer,
        matchMedia: (query) =>
          ({ matches: query.includes('reduce') }) as MediaQueryList,
      },
    )
    expect(parts(root, 'reveal.Item')[0]?.hasAttribute('data-in')).toBe(true)
  })
})

function swipe(target: Element, fromX: number, toX: number) {
  const touch = (x: number) => [{ clientX: x, clientY: 100 }]
  const start = new Event('touchstart', { bubbles: true })
  Object.assign(start, { touches: touch(fromX) })
  const end = new Event('touchend', { bubbles: true })
  Object.assign(end, { changedTouches: touch(toX) })
  target.dispatchEvent(start)
  target.dispatchEvent(end)
}
