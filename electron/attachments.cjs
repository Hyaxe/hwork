const { validProvider } = require('./providers/registry.cjs')
const fs = require('node:fs')
const path = require('node:path')
const { randomUUID, createHash } = require('node:crypto')
const maxFile = 4 * 1024 * 1024
const maxTotal = 8 * 1024 * 1024
const issued = new WeakMap()
const invalid = 'Choose a local PNG, JPEG, WebP or GIF image of up to 4 MiB.'
const changed = 'An image changed or is no longer available. Remove it and choose it again.'

function check(condition, message = invalid) {
  if (!condition) throw new Error(message)
}

function dimensions(bytes, type) {
  if (type === 'image/gif') {
    check(
      bytes.length >= 14 && /^GIF8[79]a$/.test(bytes.toString('ascii', 0, 6)) && bytes.at(-1) === 59
    )
    return [bytes.readUInt16LE(6), bytes.readUInt16LE(8)]
  }
  if (type === 'image/webp') {
    check(
      bytes.length >= 25 &&
        bytes.toString('ascii', 0, 4) === 'RIFF' &&
        bytes.readUInt32LE(4) + 8 === bytes.length &&
        bytes.toString('ascii', 8, 12) === 'WEBP'
    )
    const kind = bytes.toString('ascii', 12, 16)
    if (kind === 'VP8X') return [1 + bytes.readUIntLE(24, 3), 1 + bytes.readUIntLE(27, 3)]
    if (kind === 'VP8L') {
      check(bytes[20] === 47)
      const packed = bytes.readUInt32LE(21)
      return [(packed & 16383) + 1, ((packed >>> 14) & 16383) + 1]
    }
    check(kind === 'VP8 ' && bytes.toString('hex', 23, 26) === '9d012a')
    return [bytes.readUInt16LE(26) & 16383, bytes.readUInt16LE(28) & 16383]
  }
  if (type === 'image/png') {
    check(
      bytes.length >= 45 &&
        bytes.subarray(0, 16).toString('hex') === '89504e470d0a1a0a0000000d49484452' &&
        bytes.subarray(-12).toString('hex') === '0000000049454e44ae426082'
    )
    return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)]
  }
  check(
    bytes.length >= 12 &&
      bytes[0] === 255 &&
      bytes[1] === 216 &&
      bytes.at(-2) === 255 &&
      bytes.at(-1) === 217
  )
  let offset = 2
  while (offset + 9 < bytes.length && bytes[offset] === 255) {
    while (bytes[offset] === 255) offset++
    const marker = bytes[offset++]
    check(offset + 8 < bytes.length)
    const length = bytes.readUInt16BE(offset)
    check(length >= 2 && offset + length <= bytes.length)
    if ([192, 193, 194].includes(marker)) {
      check(length >= 8)
      return [bytes.readUInt16BE(offset + 5), bytes.readUInt16BE(offset + 3)]
    }
    offset += length
  }
  throw new Error(invalid)
}

function snapshot(file, expected) {
  let fd
  try {
    check(
      typeof file === 'string' &&
        path.isAbsolute(file) &&
        file.length <= 2048 &&
        !/^[/\\]{2}/.test(file) &&
        !/\p{Cc}|\p{Cf}/u.test(file)
    )
    check(!file.slice(path.parse(file).root.length).includes(':'))
    check(/\.(png|jpe?g|webp|gif)$/i.test(file))
    check(
      path.relative(file, fs.realpathSync.native(file)) === '' && !fs.lstatSync(file).isSymbolicLink()
    )
    fd = fs.openSync(file, 'r')
    const st = fs.fstatSync(fd, { bigint: true })
    check(st.isFile() && st.nlink === 1n && st.size > 0n && st.size <= maxFile)
    const bytes = Buffer.alloc(Number(st.size))
    let n = 0
    while (n < bytes.length) {
      const amount = fs.readSync(fd, bytes, n, bytes.length - n, null)
      check(amount > 0)
      n += amount
    }
    const stamp = [
      st.dev,
      st.ino,
      st.size,
      st.mtimeNs,
      createHash('sha256').update(bytes).digest('hex')
    ].join(':')
    if (expected) {
      check(expected === stamp)
      return bytes
    }
    const type = 'image/' + path.extname(file).slice(1).toLowerCase().replace(/^jpg$/, 'jpeg')
    const [width, height] = dimensions(bytes, type)
    check(width > 0 && height > 0 && width <= 8192 && height <= 8192 && width * height <= 16_000_000)
    return {
      file,
      stamp,
      type,
      info: {
        preview:
          bytes.length <= 1500000 ? 'data:' + type + ';base64,' + bytes.toString('base64') : null,
        id: randomUUID(),
        name: path.basename(file),
        size: bytes.length,
        width,
        height
      }
    }
  } catch {
    throw new Error(expected ? changed : invalid)
  } finally {
    if (fd !== undefined) fs.closeSync(fd)
  }
}

async function validated(file) {
  const item = snapshot(file)
  const bytes = snapshot(file, item.stamp)
  try {
    const image = require('sharp')(bytes, {
      animated: true,
      limitInputPixels: 16_000_000,
      failOn: 'error'
    })
    const metadata = await image.metadata()
    check('image/' + metadata.format === item.type)
    check(
      metadata.width === item.info.width &&
        (metadata.pageHeight ?? metadata.height) === item.info.height
    )
    check(metadata.width * metadata.height <= 16_000_000)
    await image.raw().toBuffer()
    return item
  } catch {
    throw new Error(invalid)
  }
}

function createAttachments(host) {
  const drafts = new Map()
  const pending = new Set()
  const inUse = new Map()
  function removeTemp(item) {
    if (!item?.temporary) return
    try {
      fs.unlinkSync(item.file)
      fs.rmdirSync(path.dirname(item.file))
      pending.delete(item)
    } catch {}
  }
  function release(token) {
    const items = inUse.get(token)
    if (!items) return
    inUse.delete(token)
    for (const item of items) removeTemp(item)
  }
  function clear(id) {
    if (id === undefined) {
      drafts.clear()
      inUse.clear()
      for (const item of pending) removeTemp(item)
    } else {
      for (const item of drafts.get(id) ?? []) removeTemp(item)
      drafts.delete(id)
    }
  }
  async function invoke(thread, p) {
    check(!thread.archived, 'Restore this thread first.')
    const id = thread.id
    const files = drafts.get(id) ?? []
    if (p.op === 'paste' || p.op === 'upload') {
      check(files.length < 4, 'Attach up to four images.')
      check(
        typeof p.data === 'string' &&
          p.data.length <= Math.ceil(maxFile / 3) * 4 &&
          ['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(p.type)
      )
      const bytes = Buffer.from(p.data, 'base64')
      check(bytes.length > 0 && bytes.length <= maxFile && bytes.toString('base64') === p.data)
      check(
        files.reduce((sum, f) => sum + f.info.size, bytes.length) <= maxTotal,
        'Attach at most 8 MiB in total.'
      )
      const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'hwork-paste-'))
      const file = path.join(dir, 'Screenshot-' + randomUUID().slice(0, 8) + '.' + p.type.slice(6))
      try {
        fs.writeFileSync(file, bytes, { flag: 'wx', mode: 0o600 })
        drafts.set(id, files)
        const item = { ...(await validated(file)), temporary: true }
        check(drafts.get(id) === files, 'The image selection changed.')
        pending.add(item)
        drafts.set(id, [...files, item])
      } catch (error) {
        fs.rmSync(file, { force: true })
        fs.rmdirSync(dir)
        throw error
      }
    } else if (p.op === 'add') {
      check(files.length < 4, 'Attach up to four images.')
      drafts.set(id, files)
      const path = await host.pick('openFile', ['png', 'jpg', 'jpeg', 'webp', 'gif'])
      check(drafts.get(id) === files, 'The image selection changed.')
      if (path) {
        const item = await validated(path)
        check(drafts.get(id) === files, 'The image selection changed.')
        check(!files.some((f) => f.stamp === item.stamp), 'This image is already attached.')
        check(
          files.reduce((sum, f) => sum + f.info.size, item.info.size) <= maxTotal,
          'Attach at most 8 MiB in total.'
        )
        drafts.set(id, [...files, item])
      }
    } else if (p.op === 'remove') {
      removeTemp(files.find((f) => f.info.id === p.key))
      drafts.set(
        id,
        files.filter((f) => f.info.id !== p.key)
      )
    } else if (p.op === 'clear') clear(id)
    else check(p.op === 'list', 'Unsupported attachment request.')
    return (drafts.get(id) ?? []).map((f) => ({ ...f.info }))
  }
  async function approve(thread, p, profile) {
    const ids = p.attachments ?? []
    check(Array.isArray(ids), 'Invalid image selection.')
    if (!ids.length) return
    check(
      !p.task && !thread.archived && thread.id === p.id && validProvider(p.provider) && profile?.exe,
      'Images require an active foreground thread and a configured provider.'
    )
    const files = drafts.get(thread.id)
    check(
      files && files.length === ids.length && files.every((f, i) => ids[i] === f.info.id),
      'The image selection changed. Review your attachments.'
    )
    for (const f of files) snapshot(f.file, f.stamp)
    const token = Object.freeze({})
    issued.set(token, {
      thread: thread.id,
      index: p.provider,
      exe: profile.exe,
      model: profile.model,
      files,
      consume() {
        check(drafts.get(thread.id) === files, changed)
        drafts.delete(thread.id)
        if (files.some((f) => f.temporary)) inUse.set(token, files)
      }
    })
    return token
  }
  function take(token) {
    if (!token) return []
    const grant = issued.get(token)
    check(grant, 'Invalid image selection.')
    const images = grant.files.map((f) => ({
      id: f.info.id,
      name: f.info.name,
      url: 'data:' + f.type + ';base64,' + snapshot(f.file, f.stamp).toString('base64')
    }))
    grant.consume()
    issued.delete(token)
    release(token)
    return images
  }
  async function restore(thread, images) {
    const staging = { id: randomUUID() }
    const before = drafts.get(thread.id)
    try {
      for (const image of images) {
        const [prefix, data] = image.url.split(',')
        await invoke(staging, { op: 'paste', type: prefix.slice(5, -7), data })
      }
      check(drafts.get(thread.id) === before, 'The image selection changed.')
      const restored = drafts.get(staging.id) || []
      const combined = [...(before || []), ...restored]
      check(
        combined.length <= 4 && combined.reduce((n, f) => n + f.info.size, 0) <= maxTotal,
        'Remove pending images before editing this message.'
      )
      restored.forEach((item, i) => {
        item.info.name = images[i].name
        item.info.id = images[i].id
      })
      drafts.set(thread.id, combined)
      drafts.delete(staging.id)
    } finally {
      clear(staging.id)
    }
  }
  const has = (id) => !!drafts.get(id)?.length
  return { invoke, has, approve, clear, release, take, restore }
}

function prepareInput(options, args) {
  const { images, thread, index, exe, model, prompt } = options
  if (images == null) return { args, stdin: prompt }
  const grant = issued.get(images)
  issued.delete(images)
  check(
    grant &&
      !options.task &&
      grant.thread === thread &&
      grant.index === index &&
      grant.exe === exe &&
      grant.model === model,
    'Invalid image approval.'
  )
  const content = [{ type: 'text', text: prompt }]
  const flags = []
  for (const f of grant.files) {
    const bytes = snapshot(f.file, f.stamp)
    if (index === 1)
      content.push({
        type: 'image',
        source: { type: 'base64', media_type: f.type, data: bytes.toString('base64') }
      })
    else flags.push(index === 0 ? '--image' : '--file', f.file)
  }
  grant.consume()
  if (index === 1)
    return {
      args: [...args, '--input-format', 'stream-json'],
      stdin: JSON.stringify({ type: 'user', message: { role: 'user', content } }) + '\n'
    }
  if (index === 0) {
    const position = args.indexOf('--json')
    check(position >= 0, 'Unknown Codex command.')
    return { args: [...args.slice(0, position), ...flags, ...args.slice(position)], stdin: prompt }
  }
  return { args: [...args, ...flags], stdin: prompt }
}
module.exports = { createAttachments, prepareInput }
