import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import tailwindConfig from '../../tailwind.config'

type Rgb = [number, number, number]

const css = readFileSync(resolve('src/app/globals.css'), 'utf8')
const root = /:root\s*\{([^}]*)\}/.exec(css)?.[1] ?? ''

function token(name: string): Rgb {
  const match = new RegExp(`--${name}:\\s*([\\d.]+)\\s+([\\d.]+)%\\s+([\\d.]+)%`).exec(root)
  if (!match) throw new Error(`Missing token --${name} in :root`)
  return hslToRgb(Number(match[1]), Number(match[2]) / 100, Number(match[3]) / 100)
}

function hslToRgb(h: number, s: number, l: number): Rgb {
  const k = (n: number) => (n + h / 30) % 12
  const a = s * Math.min(l, 1 - l)
  const channel = (n: number) => 255 * (l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1))))
  return [channel(0), channel(8), channel(4)]
}

function luminance([r, g, b]: Rgb) {
  const [lr, lg, lb] = [r, g, b].map((value) => {
    const c = value / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * lr + 0.7152 * lg + 0.0722 * lb
}

function ratio(a: Rgb, b: Rgb) {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (light + 0.05) / (dark + 0.05)
}

// Alpha composite of `top` at `alpha` over an opaque `bottom`.
function over(top: Rgb, bottom: Rgb, alpha: number): Rgb {
  return top.map((value, i) => value * alpha + bottom[i] * (1 - alpha)) as Rgb
}

const WHITE: Rgb = [255, 255, 255]
const SLATE_100: Rgb = [241, 245, 249]
const AA = 4.5

describe('brand and error tokens meet WCAG AA (4.5:1)', () => {
  it('primary button at rest', () => {
    expect(ratio(token('primary-foreground'), token('primary'))).toBeGreaterThanOrEqual(AA)
  })

  it('primary button on hover', () => {
    const buttonSource = readFileSync(resolve('src/components/ui/button.tsx'), 'utf8')
    const defaultVariant = /default:\s*"([^"]*)"/.exec(buttonSource)?.[1] ?? ''
    // The hover background must be an opaque token, not primary at partial opacity over white.
    expect(defaultVariant).toContain('hover:bg-primary-hover')
    expect(ratio(token('primary-foreground'), token('primary-hover'))).toBeGreaterThanOrEqual(AA)
  })

  it('primary as text on white and on slate-100', () => {
    expect(ratio(token('primary'), WHITE)).toBeGreaterThanOrEqual(AA)
    expect(ratio(token('primary'), SLATE_100)).toBeGreaterThanOrEqual(AA)
  })

  it('error toast title and its description at 90% opacity', () => {
    const background = token('destructive')
    const foreground = token('destructive-foreground')
    expect(ratio(foreground, background)).toBeGreaterThanOrEqual(AA)
    expect(ratio(over(foreground, background, 0.9), background)).toBeGreaterThanOrEqual(AA)
  })

  it('exposes primary-hover to Tailwind', () => {
    const colors = tailwindConfig.theme.extend.colors as unknown as { primary: Record<string, string> }
    expect(colors.primary.hover).toBe('hsl(var(--primary-hover))')
  })
})

describe('loading dots animation', () => {
  it('the flashing utility points at a keyframe that exists', () => {
    const { animation, keyframes } = tailwindConfig.theme.extend
    const name = animation.flashing.split(' ')[0]
    expect(Object.keys(keyframes)).toContain(name)
  })
})
