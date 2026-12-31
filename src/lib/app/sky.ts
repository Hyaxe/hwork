/** Draws slow clouds of dots, stars and small sparkles. Dots sit on a fixed grid and only light up or go out. */
const cell = 7
const frame = 1000 / 12
const color = '205 214 235'
/** Ordered dithering, which turns a soft cloud into evenly spread dots. */
const bayer = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((n) => (n + 0.5) / 16)
const began = Date.now() - Math.random() * 3600000

function hash(x: number, y: number) {
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263)
  n = Math.imul(n ^ (n >>> 13), 1274126177)
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296
}
function noise(x: number, y: number) {
  const left = Math.floor(x)
  const top = Math.floor(y)
  const u = (x - left) ** 2 * (3 - 2 * (x - left))
  const v = (y - top) ** 2 * (3 - 2 * (y - top))
  const above = hash(left, top) * (1 - u) + hash(left + 1, top) * u
  const below = hash(left, top + 1) * (1 - u) + hash(left + 1, top + 1) * u
  return above * (1 - v) + below * v
}
/** How dense a cloud is at one place, from 0 for clear sky to 1. */
export function cloud(x: number, y: number, seconds: number) {
  const drift = seconds * 0.035
  const value =
    noise(x * 0.045 + drift, y * 0.075 + drift * 0.2) * 0.62 +
    noise(x * 0.13 - drift * 0.6, y * 0.17 + 40) * 0.26 +
    noise(x * 0.34 + 90, y * 0.38 - drift) * 0.12
  return Math.min(1, Math.max(0, (value - 0.53) * 3.4))
}

function draw(canvas: HTMLCanvasElement, context: CanvasRenderingContext2D, now: number) {
  const ratio = canvas.width / canvas.clientWidth
  const step = cell * ratio
  const dot = Math.max(1, Math.round(1.6 * ratio))
  const columns = Math.ceil(canvas.width / step)
  const rows = Math.ceil(canvas.height / step)
  const seconds = (now - began) / 1000
  context.clearRect(0, 0, canvas.width, canvas.height)
  const levels: number[][] = [[], [], []]
  for (let y = 0; y < rows; y++)
    for (let x = 0; x < columns; x++) {
      const density = cloud(x, y, seconds)
      if (density > bayer[(y % 4) * 4 + (x % 4)])
        levels[Math.min(2, Math.floor(density * 3))].push(x, y)
    }
  levels.forEach((dots, level) => {
    context.fillStyle = `rgb(${color} / ${[17, 27, 40][level]}%)`
    for (let i = 0; i < dots.length; i += 2)
      context.fillRect(Math.round(dots[i] * step), Math.round(dots[i + 1] * step), dot, dot)
  })
  const stars = Math.round((columns * rows) / 260)
  for (let i = 0; i < stars; i++) {
    const x = Math.round(Math.floor(hash(i, 7) * columns) * step)
    const y = Math.round(Math.floor(hash(i, 19) * rows) * step)
    const pulse = 0.5 + 0.5 * Math.sin(seconds * (0.4 + hash(i, 3)) + i * 2.4)
    context.fillStyle = `rgb(${color} / ${Math.round(14 + pulse * 44)}%)`
    context.fillRect(x, y, dot, dot)
    // Every ninth star opens into a small cross at its brightest.
    if (i % 9 || pulse < 0.55) continue
    context.fillStyle = `rgb(${color} / ${Math.round((pulse - 0.55) * 170)}%)`
    for (const [dx, dy] of [
      [-1, 0],
      [1, 0],
      [0, -1],
      [0, 1]
    ])
      context.fillRect(x + dx * dot * 1.5, y + dy * dot * 1.5, dot, dot)
  }
}

/** Runs only while the canvas can be seen, and stands still for people who ask for less motion. */
export function sky(paused: () => boolean) {
  return (canvas: HTMLCanvasElement) => {
    const context = canvas.getContext('2d')!
    const still = matchMedia('(prefers-reduced-motion: reduce)')
    let seen = false
    let timer: ReturnType<typeof setInterval> | undefined
    const paint = () => {
      if (canvas.width && canvas.clientWidth) draw(canvas, context, Date.now())
    }
    const update = () => {
      clearInterval(timer)
      timer = undefined
      if (!seen || document.hidden) return
      paint()
      if (!still.matches) timer = setInterval(() => paused() || paint(), frame)
    }
    const size = new ResizeObserver(() => {
      const ratio = Math.min(2, devicePixelRatio)
      canvas.width = Math.round(canvas.clientWidth * ratio)
      canvas.height = Math.round(canvas.clientHeight * ratio)
      paint()
    })
    const view = new IntersectionObserver(([entry]) => {
      seen = entry.isIntersecting
      update()
    })
    size.observe(canvas)
    view.observe(canvas)
    document.addEventListener('visibilitychange', update)
    still.addEventListener('change', update)
    return () => {
      clearInterval(timer)
      size.disconnect()
      view.disconnect()
      document.removeEventListener('visibilitychange', update)
      still.removeEventListener('change', update)
    }
  }
}
