import { SvelteMap, SvelteSet } from 'svelte/reactivity'
import type { EditorState } from '@codemirror/state'
import { call } from '$lib/api'
import { app } from '$lib/app/app.svelte'

export type Node = { path: string; name: string; directory: boolean }
type Document = { text: string; version: string; eol: string; bom: boolean; sensitive: boolean }

/** An opened file. Unsaved text stays here until the user saves or drops it. */
export class Buffer {
  text = $state('')
  disk = $state.raw<Document | null>(null)
  /** The newer version on disk, while the user decides what to do with their edits. */
  conflict = $state.raw<Document | null>(null)
  error = $state('')
  saving = $state(false)
  /** Changes when the text was replaced from outside the editor. */
  revision = $state(0)
  dirty = $derived(!!this.disk && this.text !== this.disk.text)
  editor?: EditorState
  opening = false
  scroll = 0
  constructor(public path: string) {}

  reset(disk: Document) {
    this.disk = disk
    this.text = disk.text
    this.conflict = null
    this.error = ''
    this.editor = undefined
    this.revision++
  }
}

export class Project {
  folders = new SvelteMap<string, { items: Node[]; partial: boolean }>()
  expanded = new SvelteSet<string>()
  buffers = new SvelteMap<string, Buffer>()
  current = $state('')
  error = $state('')
  buffer = $derived(this.buffers.get(this.current))
  unsaved = $derived([...this.buffers.values()].filter((b) => b.dirty).map((b) => b.path))

  constructor(readonly folder: string) {}

  api = <T = any>(action: string, payload: Record<string, unknown> = {}) =>
    call<T>('files', action, { folder: this.folder, ...payload })

  async load(path = '', refresh = false) {
    try {
      this.folders.set(path, await this.api('list', { path, refresh }))
      if (!path) this.error = ''
    } catch (error) {
      if (path) {
        this.folders.delete(path)
        this.expanded.delete(path)
      } else this.error = (error as Error).message
    }
  }

  toggle(path: string) {
    if (this.expanded.has(path)) return void this.expanded.delete(path)
    this.expanded.add(path)
    void this.load(path)
  }

  /** Opens the folders above a file, so it is visible in the tree. */
  async show(path: string) {
    const parts = path.split('/').slice(0, -1)
    for (let i = 1; i <= parts.length; i++) {
      const parent = parts.slice(0, i).join('/')
      this.expanded.add(parent)
      if (!this.folders.has(parent)) await this.load(parent)
    }
  }

  async open(path: string) {
    this.current = path
    void this.show(path)
    const known = this.buffers.get(path)
    if (known?.disk) return void this.check(path)
    if (known?.opening) return
    const buffer = known ?? new Buffer(path)
    buffer.opening = true
    this.buffers.set(path, buffer)
    // Clean files are cheap to read again, so only a few stay in memory.
    for (const [key, other] of this.buffers) {
      if (this.buffers.size <= 20) break
      if (key !== path && !other.dirty) this.buffers.delete(key)
    }
    try {
      buffer.error = ''
      const disk = await this.api<Document>('open', { path })
      if (!buffer.disk) buffer.reset(disk)
    } catch (error) {
      buffer.error = (error as Error).message
    } finally {
      buffer.opening = false
    }
  }

  /** Compares an open file with the disk. Clean files follow it, edited ones raise a conflict. */
  async check(path: string) {
    const buffer = this.buffers.get(path)
    if (!buffer || buffer.saving) return
    try {
      const disk = await this.api<Document>('open', { path })
      if (buffer.saving || disk.version === buffer.disk?.version) return
      if (!buffer.disk || !buffer.dirty || disk.text === buffer.text) {
        const same = disk.text === buffer.text
        if (same) Object.assign(buffer, { disk, conflict: null, error: '' })
        else buffer.reset(disk)
      } else if (disk.text === buffer.disk.text) buffer.disk = disk
      else buffer.conflict = disk
    } catch (error) {
      if (!buffer.dirty) buffer.error = (error as Error).message
    }
  }

  async save(path = this.current) {
    const buffer = this.buffers.get(path)
    if (!buffer?.disk || !buffer.dirty || buffer.saving) return
    if (buffer.conflict) return app.toast('Choose which version to keep first.', 'error')
    buffer.saving = true
    const text = buffer.text
    try {
      const disk = await this.api<Document>('save', { path, version: buffer.disk.version, text })
      buffer.disk = disk
    } catch (error) {
      buffer.saving = false
      await this.check(path)
      if (!buffer.conflict) app.error(error)
    } finally {
      buffer.saving = false
    }
  }

  async refresh() {
    await Promise.all(['', ...this.expanded].map((path) => this.load(path)))
    for (const path of this.buffers.keys()) void this.check(path)
  }

  async create(path: string, directory: boolean) {
    await this.api('create', { path, directory })
    await this.load(path.split('/').slice(0, -1).join('/'), true)
    if (directory) (this.expanded.add(path), await this.load(path))
    else await this.open(path)
  }

  /** Files at or below a path with text that is not on disk. */
  drafts = (path: string) => this.unsaved.filter((key) => key === path || key.startsWith(path + '/'))

  async rename(path: string, to: string) {
    const [draft] = this.drafts(to).filter((key) => key !== path && !key.startsWith(path + '/'))
    if (draft) throw new Error(draft + ' has unsaved text here. Save it or copy it first.')
    await this.api('rename', { path, to })
    const moved = (key: string) =>
      key === path ? to : key.startsWith(path + '/') ? to + key.slice(path.length) : key
    for (const [key, buffer] of [...this.buffers]) {
      if (moved(key) === key) continue
      this.buffers.delete(key)
      buffer.path = moved(key)
      this.buffers.set(buffer.path, buffer)
      void this.check(buffer.path)
    }
    this.current = moved(this.current)
    for (const key of [...this.expanded])
      if (moved(key) !== key) (this.expanded.delete(key), this.expanded.add(moved(key)))
    await this.refresh()
  }

  async remove(path: string) {
    await this.api('delete', { path })
    for (const key of [...this.buffers.keys()])
      if (key === path || key.startsWith(path + '/')) this.buffers.delete(key)
    if (!this.buffers.has(this.current)) this.current = ''
    this.expanded.delete(path)
    await this.load(path.split('/').slice(0, -1).join('/'), true)
  }
}

const projects = new Map<string, Project>()
/** Kept per folder, so unsaved text and open folders survive a tab or thread change. */
export function project(folder: string) {
  if (!projects.has(folder)) projects.set(folder, new Project(folder))
  return projects.get(folder)!
}
export const hasUnsavedFiles = () => [...projects.values()].some((p) => p.unsaved.length)
