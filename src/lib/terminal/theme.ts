import type { ITheme } from '@xterm/xterm'

const hue = (token: string, value: number) => `oklch(from var(${token}) l c ${value})`
const bright = (color: string) => `oklch(from ${color} calc(l + 0.08) c h)`
const base = {
  background: 'var(--well)',
  foreground: 'var(--foreground)',
  cursor: 'var(--foreground)',
  cursorAccent: 'var(--well)',
  black: 'oklch(from var(--faint) 0.36 c h)',
  red: 'var(--destructive)',
  green: 'var(--positive)',
  yellow: 'var(--waiting)',
  blue: 'var(--working)',
  magenta: hue('--working', 318),
  cyan: hue('--positive', 205),
  white: 'var(--secondary-foreground)',
  brightBlack: 'var(--faint)',
  brightWhite: 'var(--foreground)'
}

/** xterm draws on a canvas, so the app tokens are resolved to plain colors here. */
export function resolveTheme(host: HTMLElement): ITheme & { match: string; matchActive: string } {
  const probe = host.appendChild(document.createElement('i'))
  const paint = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
  const resolve = (color: string) => {
    probe.style.color = color
    paint.clearRect(0, 0, 1, 1)
    paint.fillStyle = getComputedStyle(probe).color
    paint.fillRect(0, 0, 1, 1)
    return (
      '#' +
      Array.from(paint.getImageData(0, 0, 1, 1).data.slice(0, 3), (n) =>
        n.toString(16).padStart(2, '0')
      ).join('')
    )
  }
  const theme: Record<string, string> = {}
  for (const [name, color] of Object.entries(base)) theme[name] = resolve(color)
  for (const name of ['red', 'green', 'yellow', 'blue', 'magenta', 'cyan'] as const)
    theme['bright' + name[0].toUpperCase() + name.slice(1)] = resolve(bright(base[name]))
  const white = resolve('var(--foreground)')
  theme.selectionBackground = resolve('oklch(from var(--working) 0.42 0.08 h)')
  theme.selectionInactiveBackground = resolve('oklch(from var(--working) 0.34 0.04 h)')
  theme.scrollbarSliderBackground = white + '24'
  theme.scrollbarSliderHoverBackground = white + '3d'
  theme.scrollbarSliderActiveBackground = white + '52'
  theme.overviewRulerBorder = theme.background
  theme.match = resolve('oklch(from var(--waiting) 0.38 0.06 h)')
  theme.matchActive = resolve('oklch(from var(--waiting) 0.55 0.11 h)')
  probe.remove()
  return theme as Record<string, string> & { match: string; matchActive: string }
}
