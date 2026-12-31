import type { SettingsPage } from '$lib/app/app.svelte'

export const pages: { id: SettingsPage; label: string; text: string }[] = [
  { id: 'general', label: 'General', text: 'How new threads start and how hwork reaches you.' },
  { id: 'projects', label: 'Projects', text: 'Their names and pictures, and which ones hwork lists.' },
  { id: 'appearance', label: 'Appearance', text: 'Text, fonts and spacing. Changes show at once.' },
  { id: 'providers', label: 'Providers', text: 'The command line tools that answer your threads.' },
  {
    id: 'usage',
    label: 'Usage',
    text: 'What is left of your plans, and what your work with each model adds up to.'
  },
  {
    id: 'git',
    label: 'Git accounts',
    text: 'The name in your commits, and the account that pushes them.'
  },
  { id: 'shortcuts', label: 'Shortcuts', text: 'Select a key to change it.' },
  { id: 'data', label: 'Data', text: 'Scheduled tasks, archived threads, import and backup.' }
]

/** Every setting that search can find. `id` matches the element id of its row. */
export const entries: {
  page: SettingsPage
  id: string
  label: string
  words: string
  view?: 'limits' | 'cost' | 'tokens'
}[] = [
  {
    page: 'general',
    id: 'default-provider',
    label: 'Default provider',
    words: 'codex claude opencode new thread'
  },
  { page: 'general', id: 'default-model', label: 'Default model', words: 'opus sonnet gpt new thread' },
  {
    page: 'general',
    id: 'default-effort',
    label: 'Default reasoning effort',
    words: 'thinking high low'
  },
  {
    page: 'general',
    id: 'default-access',
    label: 'Default access',
    words: 'permission approval plan ask edits full mode'
  },
  {
    page: 'general',
    id: 'learn',
    label: 'Learn mode',
    words: 'quiz tutor teach questions review recommended decide study'
  },
  {
    page: 'general',
    id: 'captures',
    label: 'Pictures of local pages',
    words: 'screenshot capture browser chrome edge localhost visual'
  },
  { page: 'general', id: 'titles', label: 'Thread titles', words: 'name rename model automatic' },
  { page: 'general', id: 'send-key', label: 'Send messages with', words: 'enter ctrl composer key' },
  {
    page: 'general',
    id: 'notifications',
    label: 'Notifications',
    words: 'windows alerts background finished'
  },
  {
    page: 'general',
    id: 'release',
    label: 'hwork updates',
    words: 'version new upgrade download restart about'
  },
  {
    page: 'projects',
    id: 'project-list',
    label: 'Projects',
    words: 'folder picture image icon photo color name rename add remove'
  },
  { page: 'appearance', id: 'ui-size', label: 'Interface text size', words: 'font scale zoom' },
  { page: 'appearance', id: 'chat-size', label: 'Chat text size', words: 'font message' },
  { page: 'appearance', id: 'code-size', label: 'Code text size', words: 'font editor diff' },
  { page: 'appearance', id: 'ui-font', label: 'Interface font', words: 'inter segoe typeface' },
  {
    page: 'appearance',
    id: 'code-font',
    label: 'Code font',
    words: 'jetbrains cascadia consolas mono typeface'
  },
  { page: 'appearance', id: 'chat-width', label: 'Chat width', words: 'column wide narrow' },
  { page: 'appearance', id: 'density', label: 'Density', words: 'compact spacious spacing' },
  {
    page: 'providers',
    id: 'provider-0',
    label: 'Codex',
    words: 'openai cli install sign in version executable configuration model'
  },
  {
    page: 'providers',
    id: 'provider-1',
    label: 'Claude',
    words: 'anthropic cli install sign in version executable configuration model'
  },
  {
    page: 'providers',
    id: 'provider-2',
    label: 'OpenCode',
    words: 'cli install sign in version executable configuration model'
  },
  {
    page: 'providers',
    id: 'provider-updates',
    label: 'Check for provider updates',
    words: 'upgrade new version cli install latest automatic npm'
  },
  {
    page: 'providers',
    id: 'more-providers',
    label: 'More providers',
    words: 'antigravity gemini grok kiro pi fx cursor muse copilot devin droid kimi omp acp cli install'
  },
  {
    page: 'usage',
    id: 'limits',
    label: 'Provider limits',
    words: 'quota reset weekly 5h plan pace left',
    view: 'limits'
  },
  {
    page: 'usage',
    id: 'spend',
    label: 'Cost',
    words: 'price usd spend money model day chart',
    view: 'cost'
  },
  {
    page: 'usage',
    id: 'spend',
    label: 'Tokens',
    words: 'input output cache model day chart',
    view: 'tokens'
  },
  {
    page: 'git',
    id: 'identities',
    label: 'Commit identities',
    words: 'author name email sign commits'
  },
  {
    page: 'git',
    id: 'accounts',
    label: 'Sign-in accounts',
    words: 'github https ssh key push pull authentication'
  },
  { page: 'git', id: 'projects', label: 'Accounts per project', words: 'repository identity' },
  { page: 'shortcuts', id: 'shortcut-list', label: 'Keyboard shortcuts', words: 'keys binding hotkey' },
  { page: 'data', id: 'schedules', label: 'Scheduled tasks', words: 'cron repeat automation' },
  { page: 'data', id: 'archived', label: 'Archived threads', words: 'restore deleted old' },
  { page: 'data', id: 'import', label: 'Import from H3 Code', words: 'history sqlite migrate' },
  { page: 'data', id: 'backup', label: 'Export and restore chats', words: 'backup archive file' },
  { page: 'data', id: 'storage', label: 'Storage', words: 'database size integrity check' }
]

export function find(query: string) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const score = (label: string) =>
    label.toLowerCase().startsWith(words[0]) ? 0 : label.toLowerCase().includes(words[0]) ? 1 : 2
  return entries
    .filter((e) => {
      const text = [e.label, e.words, pages.find((p) => p.id === e.page)!.label].join(' ').toLowerCase()
      return words.every((w) => text.includes(w))
    })
    .sort((a, b) => score(a.label) - score(b.label))
}
