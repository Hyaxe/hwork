import { app } from '$lib/app/app.svelte'

export type OpenFile = { path: string; line?: number; at: number }

/** Lets any screen show a project file in the thread's Files panel. */
class Files {
  request = $state<OpenFile | null>(null)

  /** Accepts project-relative and absolute paths, with an optional `:line` suffix. */
  open(path: string, line?: number) {
    const suffix = /^(.+?):(\d+)(?::\d+|-\d+)?$/.exec(path)
    if (suffix && !/^[a-z]$/i.test(suffix[1])) {
      path = suffix[1]
      line ??= Number(suffix[2])
    }
    path = path.replaceAll('\\', '/').replace(/^\.\//, '')
    const folder = (app.current?.folder ?? '').replaceAll('\\', '/').replace(/\/$/, '')
    if (folder && path.toLowerCase().startsWith(folder.toLowerCase() + '/'))
      path = path.slice(folder.length + 1)
    else if (/^([a-z]:)?\//i.test(path)) return app.toast('That file is outside this project.', 'error')
    this.request = { path, line, at: Date.now() }
    app.area = 'threads'
    app.settingsPage = null
    app.panelTab = 'files'
    app.remember()
  }
}

export const files = new Files()
