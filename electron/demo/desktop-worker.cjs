const { parentPort, workerData } = require('node:worker_threads')
const sharp = require('sharp')
const { createScreen } = require('../servers/desktop/screen.cjs')
const { serve } = require('../servers/desktop/serve.cjs')

/** Draws a desktop with one window to move and write in, in place of a real server. */
const rows = [
  [0x02, '1234567890'],
  [0x10, 'qwertyuiop'],
  [0x1e, 'asdfghjkl'],
  [0x2c, 'zxcvbnm,.-'],
  [0x39, ' ']
]
const keys = new Map(rows.flatMap(([first, text]) => [...text].map((char, at) => [first + at, char])))
const enter = 0x1c
const backspace = 0x0e
const shifts = [0x2a, 0x36]

const note = { x: 120, y: 90, w: 560, h: 340, text: 'This desktop is simulated.\nType here.\n' }
let size = { width: workerData.width, height: workerData.height },
  held = null,
  pointer = { x: 0, y: 0 },
  shift = false,
  chosen = false,
  drawing = false,
  again = false

const escape = (text) =>
  text.replace(/[&<>]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[char])

function scene() {
  const { width, height } = size
  const lines = note.text.split('\n').slice(-12)
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" font-family="Segoe UI, sans-serif">
<defs><linearGradient id="sky" x2="1" y2="1"><stop stop-color="#12324a"/><stop offset="1" stop-color="#2b6f86"/></linearGradient></defs>
<rect width="100%" height="100%" fill="url(#sky)"/>
<circle cx="${width * 0.78}" cy="${height * 0.36}" r="${height * 0.2}" fill="#fff" opacity=".07"/>
<rect x="14" y="18" width="72" height="72" rx="4" fill="#fff" opacity="${chosen ? 0.25 : 0}"/>
<g fill="#fff" font-size="13" text-anchor="middle"><rect x="30" y="28" width="40" height="32" rx="3" fill="#e9c46a"/><text x="50" y="80">Reports</text>
<rect x="30" y="110" width="40" height="32" rx="3" fill="#8ecae6"/><text x="50" y="162">Orders</text></g>
<g transform="translate(${note.x} ${note.y})"><rect width="${note.w}" height="${note.h}" rx="8" fill="#fbfbfb" stroke="#0004"/>
<path d="M0 34V8a8 8 0 0 1 8-8h${note.w - 16}a8 8 0 0 1 8 8v26z" fill="#e6ebee"/>
<text x="14" y="23" font-size="14" fill="#222">Notes</text><path d="m${note.w - 24} 12 10 10m0-10-10 10" stroke="#444" stroke-width="1.5"/>
<g font-size="16" fill="#1b1b1b">${lines.map((line, at) => `<text x="16" y="${62 + at * 24}" xml:space="preserve">${escape(line) + (at === lines.length - 1 ? '|' : '')}</text>`).join('')}</g></g>
<rect y="${height - 44}" width="${width}" height="44" fill="#0d1b24" opacity=".92"/>
<g fill="#5cc8f2"><path d="M16 ${height - 32}h9v9h-9zM27 ${height - 32}h9v9h-9zM16 ${height - 21}h9v9h-9zM27 ${height - 21}h9v9h-9z"/></g>
<text x="${width - 16}" y="${height - 17}" font-size="13" fill="#fff" text-anchor="end">Orbit Desktop, simulated</text></svg>`
}
async function paint() {
  if (drawing) return void (again = true)
  drawing = true
  do {
    again = false
    const { width, height } = size
    const { data } = await sharp(Buffer.from(scene())).ensureAlpha().raw().toBuffer({
      resolveWithObject: true
    })
    if (width !== size.width || height !== size.height) again = true
    else {
      if (screen.size.width !== width || screen.size.height !== height) screen.resize(width, height)
      screen.draw(data, 0, 0, width, height)
    }
  } while (again)
  drawing = false
}
function input(events) {
  for (const [kind, a, b] of events) {
    if (kind === 'move') {
      pointer = { x: a, y: b }
      if (held) {
        note.x = Math.max(0, a - held.x)
        note.y = Math.max(0, b - held.y)
      }
    } else if (kind === 'button' && a === 0) {
      if (b) chosen = pointer.x < 100 && pointer.y < 90
      const x = pointer.x - note.x
      const y = pointer.y - note.y
      held = b && x >= 0 && x < note.w && y >= 0 && y < 34 ? { x, y } : null
    } else if (kind === 'char') note.text += a
    else if (kind === 'key') {
      if (shifts.includes(a)) shift = b
      else if (b && a === backspace) note.text = note.text.slice(0, -1)
      else if (b && a === enter) note.text += '\n'
      else if (b && keys.has(a)) note.text += shift ? keys.get(a).toUpperCase() : keys.get(a)
    } else if (kind === 'release') {
      held = null
      shift = false
    }
  }
  void paint()
}
const { screen } = serve(parentPort, createScreen, {
  input,
  resize(next) {
    size = next
    void paint()
  },
  paste(text) {
    note.text += text.slice(0, 2000)
    void paint()
  }
})
parentPort.on('message', ({ stop }) => stop && process.exit())
void paint().then(() => parentPort.postMessage({ ready: true }))
