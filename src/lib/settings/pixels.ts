/** The dot language of the empty thread's sky, used for data: a fixed grid whose dots light up. */
export const bayer = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((n) => (n + 0.5) / 16)
export const grain = (x: number, y: number) => bayer[(y & 3) * 4 + (x & 3)]

/** Sizes the canvas for the screen and clears it. Coordinates stay in CSS pixels. */
export function prepare(canvas: HTMLCanvasElement, width: number, height: number) {
  const ratio = window.devicePixelRatio || 1
  canvas.width = Math.round(width * ratio)
  canvas.height = Math.round(height * ratio)
  const context = canvas.getContext('2d')!
  context.setTransform(ratio, 0, 0, ratio, 0, 0)
  return context
}
/** Canvas does not know CSS variables, so the element itself works the colour out. */
export function resolve(canvas: HTMLCanvasElement, color: string) {
  canvas.style.color = color
  return getComputedStyle(canvas).color
}
