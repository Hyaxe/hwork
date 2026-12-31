/** More changes than this between two frames go out as the box around them. */
const most = 48

const area = ({ w, h }) => w * h
const around = (rects) => {
  const x = Math.min(...rects.map((r) => r.x))
  const y = Math.min(...rects.map((r) => r.y))
  return {
    x,
    y,
    w: Math.max(...rects.map((r) => r.x + r.w)) - x,
    h: Math.max(...rects.map((r) => r.y + r.h)) - y
  }
}
const inside = (a, b) => a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.h <= b.y + b.h

/**
 * The picture of a desktop and what each window still has to receive of it. A window asks for the next frame
 * after drawing the last one, so a slow window skips frames and never makes a queue.
 *
 * A frame is a byte 1, a zero, the number of areas (uint16), x, y, width and height of each (uint16, little
 * endian) and then their RGBA pixels in the same order.
 */
function createScreen(send) {
  const viewers = new Map()
  let width = 0,
    height = 0,
    pixels = Buffer.alloc(0),
    planned = false,
    drawn = 0

  function mark(viewer, rect) {
    if (viewer.rects.some((other) => inside(rect, other))) return
    viewer.rects = viewer.rects.filter((other) => !inside(other, rect))
    viewer.rects.push(rect)
    const box = viewer.rects.length > 1 && around(viewer.rects)
    if (
      box &&
      (viewer.rects.length > most || viewer.rects.reduce((sum, r) => sum + area(r), 0) >= area(box))
    )
      viewer.rects = [box]
  }
  function frame(rects) {
    const head = 4 + rects.length * 8
    const bytes = Buffer.from(new ArrayBuffer(head + rects.reduce((sum, r) => sum + area(r) * 4, 0)))
    bytes[0] = 1
    bytes.writeUInt16LE(rects.length, 2)
    let to = head
    rects.forEach(({ x, y, w, h }, index) => {
      for (const [place, value] of [x, y, w, h].entries())
        bytes.writeUInt16LE(value, 4 + index * 8 + place * 2)
      for (let row = y; row < y + h; row++) {
        const from = (row * width + x) * 4
        to += pixels.copy(bytes, to, from, from + w * 4)
      }
    })
    return bytes
  }
  function flush() {
    planned = false
    for (const [id, viewer] of viewers) {
      if (!viewer.ready || !viewer.rects.length) continue
      viewer.ready = false
      send(id, frame(viewer.rects))
      viewer.rects = []
    }
  }
  /** Drawing comes in many small steps, so everything of one turn goes out together. */
  function plan() {
    if (planned) return
    planned = true
    setImmediate(flush)
  }
  function whole(viewer, id) {
    viewer.rects = width && height ? [{ x: 0, y: 0, w: width, h: height }] : []
    send(id, { size: { width, height } })
  }
  return {
    get size() {
      return { width, height }
    },
    /** When the picture changed last. */
    get drawn() {
      return drawn
    },
    /** The RGBA pixels of the whole picture. */
    copy: () => new Uint8Array(pixels),
    resize(w, h) {
      drawn = Date.now()
      width = w
      height = h
      pixels = Buffer.alloc(w * h * 4)
      for (let at = 3; at < pixels.length; at += 4) pixels[at] = 255
      for (const [id, viewer] of viewers) whole(viewer, id)
      plan()
    },
    /** Takes RGBA pixels of an area. What falls outside of the picture is left out. */
    draw(data, x, y, w, h) {
      const source = Buffer.from(data.buffer, data.byteOffset, data.byteLength)
      const wide = Math.min(w, width - x)
      const tall = Math.min(h, height - y)
      if (x < 0 || y < 0 || wide <= 0 || tall <= 0) return
      drawn = Date.now()
      for (let row = 0; row < tall; row++)
        source.copy(pixels, ((y + row) * width + x) * 4, row * w * 4, (row * w + wide) * 4)
      for (const viewer of viewers.values()) mark(viewer, { x, y, w: wide, h: tall })
      plan()
    },
    add(id) {
      const viewer = { rects: [], ready: true }
      viewers.set(id, viewer)
      whole(viewer, id)
      plan()
    },
    /** The window has drawn its last frame. */
    next(id) {
      const viewer = viewers.get(id)
      if (!viewer) return
      viewer.ready = true
      plan()
    },
    remove: (id) => viewers.delete(id)
  }
}
module.exports = { createScreen }
