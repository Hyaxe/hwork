import { preferences } from '$lib/settings/preferences.svelte'
import { scancodes } from './scancodes'

type Input = [kind: string, ...values: (number | boolean)[]]
type Size = { width: number; height: number; scale: number }
/** Keys that say the state of a light. The state travels, because the press alone could turn it around. */
const lights = ['ScrollLock', 'NumLock', 'CapsLock', 'KanaMode']
/** Changing area works from anywhere, as in a terminal. */
const ours = ['threads', 'servers', 'databases']
/** Sound that waits longer than this, in seconds, is dropped to catch up with the picture. */
const latest = 0.4

/** The picture that fills an element, in pixels of the screen. */
export function sizeOf(element: Element): Size {
  const ratio = devicePixelRatio
  return {
    width: Math.round(element.clientWidth * ratio),
    height: Math.round(element.clientHeight * ratio),
    scale: Math.round(ratio * 100)
  }
}

/** One window on a remote desktop. The runtime keeps the session, and the password with it. */
export class Desktop {
  readonly server: string
  /** Pixels of the remote picture. Zero until the first one arrives. */
  width = $state(0)
  height = $state(0)
  cursor = $state('default')
  live = $state(false)
  #canvas: HTMLCanvasElement
  #room: HTMLElement
  #keyboard: HTMLTextAreaElement
  #ended: (reason: string) => void
  #socket: WebSocket | undefined
  #retry: ReturnType<typeof setTimeout> | undefined
  #closed = false
  #asked = ''
  #move: Input | null = null
  #frame = 0
  #paste: { code: number; timer: ReturnType<typeof setTimeout> } | null = null
  #lights = -1
  #sound: AudioContext | undefined
  #next = 0

  constructor(
    server: string,
    view: { canvas: HTMLCanvasElement; room: HTMLElement; keyboard: HTMLTextAreaElement },
    ended: (reason: string) => void
  ) {
    this.server = server
    this.#canvas = view.canvas
    this.#room = view.room
    this.#keyboard = view.keyboard
    this.#ended = ended
    this.#open()
  }
  #open() {
    const socket = new WebSocket(
      `ws://${location.host}/desktop?server=${encodeURIComponent(this.server)}`
    )
    this.#socket = socket
    socket.binaryType = 'arraybuffer'
    socket.onmessage = ({ data }) => {
      if (typeof data === 'string') this.#told(JSON.parse(data))
      else if (new Uint8Array(data, 0, 1)[0] === 1) this.#draw(data)
      else this.#play(data)
    }
    socket.onclose = () => {
      this.live = false
      this.#lights = -1
      if (!this.#closed) this.#retry = setTimeout(() => this.#open(), 1500)
    }
  }
  #send(message: object) {
    if (this.#socket?.readyState === WebSocket.OPEN) this.#socket.send(JSON.stringify(message))
  }
  #told(message: {
    size?: { width: number; height: number }
    cursor?: string | { image: string; x: number; y: number }
    clipboard?: string
    ended?: string
  }) {
    if (message.size) {
      const { width, height } = message.size
      // Setting the size clears the canvas, so an unchanged one is left alone.
      if (this.#canvas.width !== width) this.#canvas.width = width
      if (this.#canvas.height !== height) this.#canvas.height = height
      this.width = width
      this.height = height
      if (width && !this.live) {
        this.live = true
        if (!this.#asked)
          this.#asked = JSON.stringify({ width: width, height, scale: sizeOf(this.#room).scale })
        this.fit()
      }
    } else if (message.cursor) {
      const { cursor } = message
      if (cursor === 'hidden') this.cursor = 'none'
      else if (typeof cursor === 'string') this.cursor = 'default'
      else if (/^data:image\/[a-z.+-]+;base64,[\w+/=]+$/.test(cursor.image))
        this.cursor = `url(${cursor.image}) ${Number(cursor.x)} ${Number(cursor.y)}, default`
    } else if (typeof message.clipboard === 'string') {
      // The browser refuses while another program is in front, and the text stays on the server.
      if (message.clipboard) navigator.clipboard.writeText(message.clipboard).catch(() => {})
    } else if (message.ended !== undefined) {
      this.#closed = true
      this.#ended(message.ended)
    }
  }
  #draw(data: ArrayBuffer) {
    const context = this.#canvas.getContext('2d', { alpha: false })!
    const view = new DataView(data)
    const count = view.getUint16(2, true)
    let from = 4 + count * 8
    for (let at = 4; at < 4 + count * 8; at += 8) {
      const [x, y, width, height] = [0, 2, 4, 6].map((place) => view.getUint16(at + place, true))
      const pixels = new Uint8ClampedArray(data, from, width * height * 4)
      context.putImageData(new ImageData(pixels, width, height), x, y)
      from += pixels.length
    }
    // The next frame is asked for when this one is on screen. A hidden window asks for none.
    requestAnimationFrame(() => this.#send({ next: true }))
  }
  #play(data: ArrayBuffer) {
    const view = new DataView(data)
    const channels = view.getUint8(1)
    const samples = new Int16Array(data, 8, (data.byteLength - 8) >> 1)
    const length = Math.floor(samples.length / channels)
    if (!length) return
    const sound = (this.#sound ??= new AudioContext())
    if (this.#next - sound.currentTime > latest) return
    const buffer = sound.createBuffer(channels, length, view.getUint32(4, true))
    for (let channel = 0; channel < channels; channel++) {
      const out = buffer.getChannelData(channel)
      for (let at = 0; at < length; at++) out[at] = samples[at * channels + channel] / 32768
    }
    const source = sound.createBufferSource()
    source.buffer = buffer
    source.connect(sound.destination)
    this.#next = Math.max(this.#next, sound.currentTime + 0.05)
    source.start(this.#next)
    this.#next += buffer.duration
  }

  /** Asks the server for a desktop as large as the room there is. Some servers keep their size. */
  fit() {
    const size = sizeOf(this.#room)
    const asked = JSON.stringify(size)
    if (!this.live || asked === this.#asked || size.width < 200 || size.height < 200) return
    this.#asked = asked
    this.#send({ size })
  }
  focus() {
    this.#keyboard.focus({ preventScroll: true })
  }
  close() {
    this.#closed = true
    clearTimeout(this.#retry)
    clearTimeout(this.#paste?.timer)
    cancelAnimationFrame(this.#frame)
    this.#socket?.close()
    void this.#sound?.close()
  }

  /* Pointer and keys */

  #input(...events: Input[]) {
    if (this.#move) events.unshift(this.#move)
    this.#move = null
    if (events.length) this.#send({ input: events })
  }
  #light(event: MouseEvent | KeyboardEvent) {
    const bits = lights.reduce((sum, name, at) => sum | (event.getModifierState(name) ? 1 << at : 0), 0)
    if (bits === this.#lights) return
    this.#lights = bits
    this.#input(['locks', bits])
  }
  move = (event: PointerEvent) => {
    const box = this.#canvas.getBoundingClientRect()
    const place = (at: number, size: number, pixels: number) =>
      Math.min(pixels - 1, Math.max(0, Math.floor((at / size) * pixels)))
    this.#move = [
      'move',
      place(event.clientX - box.left, box.width, this.width),
      place(event.clientY - box.top, box.height, this.height)
    ]
    if (!this.#frame)
      this.#frame = requestAnimationFrame(() => {
        this.#frame = 0
        this.#input()
      })
  }
  press = (event: PointerEvent) => {
    event.preventDefault()
    this.#canvas.setPointerCapture(event.pointerId)
    this.focus()
    this.#light(event)
    this.move(event)
    this.#input(['button', event.button, true])
  }
  /** A second button does not start a new press, it arrives as a move that says which button changed. */
  drag = (event: PointerEvent) => {
    this.move(event)
    if (event.button < 0) return
    const bit = [1, 4, 2, 8, 16][event.button]
    this.#input(['button', event.button, (event.buttons & bit) !== 0])
  }
  release = (event: PointerEvent) => {
    event.preventDefault()
    this.move(event)
    this.#input(['button', event.button, false])
  }
  wheel = (event: WheelEvent) => {
    event.preventDefault()
    const vertical = event.deltaY !== 0
    const turn = Math.max(-32767, Math.min(32767, vertical ? event.deltaY : event.deltaX))
    this.#input(['wheel', vertical, -turn, event.deltaMode])
  }
  key = (event: KeyboardEvent) => {
    if (ours.includes(preferences.action(event) ?? '')) return
    event.stopPropagation()
    const down = event.type === 'keydown'
    const code = scancodes.get(event.code)
    // Windows opens its own Start menu too, except in full screen where the key belongs to the desktop.
    if (!code || (event.code.startsWith('Meta') && !document.fullscreenElement)) return
    if (lights.includes(event.code)) {
      event.preventDefault()
      return this.#light(event)
    }
    if (down) this.#light(event)
    const pastes =
      (event.code === 'KeyV' && event.ctrlKey && !event.altKey) ||
      (event.code === 'Insert' && event.shiftKey && !event.ctrlKey)
    if (down && pastes && !event.repeat) {
      // Left to the browser, which answers with the text. The key follows once the server has it.
      this.#pasted()
      this.#paste = { code, timer: setTimeout(() => this.#pasted(), 150) }
      return
    }
    event.preventDefault()
    this.#pasted()
    this.#input(['key', code, down])
  }
  paste = (event: ClipboardEvent) => {
    event.preventDefault()
    this.#pasted(event.clipboardData?.getData('text/plain'))
  }
  /** Sends the key that was held back for the clipboard. */
  #pasted(text?: string) {
    if (!this.#paste) return
    clearTimeout(this.#paste.timer)
    const { code } = this.#paste
    this.#paste = null
    if (text) this.#send({ paste: text })
    this.#input(['key', code, true])
  }
  /** Nothing may stay pressed on the server while the keyboard is somewhere else. */
  blur = () => {
    this.#pasted()
    this.#lights = -1
    this.#input(['release'])
  }
  combine(...names: string[]) {
    const codes = names.flatMap((name) => scancodes.get(name) ?? [])
    this.#input(
      ...codes.map((code): Input => ['key', code, true]),
      ...codes.reverse().map((code): Input => ['key', code, false])
    )
    this.focus()
  }
  /** The keyboard lock gives the desktop keys such as Alt+Tab and Escape. */
  async enlarge() {
    await this.#room.requestFullscreen()
    const { keyboard } = navigator as { keyboard?: { lock?: () => Promise<void> } }
    await keyboard?.lock?.().catch(() => {})
    this.focus()
  }
}
