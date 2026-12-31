import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { fileLink } from '../src/lib/files/link.ts'

const slug = `/** Turns a title into the last part of an address. */
export function slugify(text) {
  return text.toLowerCase().trim().replaceAll(' ', '-')
}
`
const project = {
  'package.json': '{ "name": "sample", "type": "module", "scripts": { "test": "node --test" } }\n',
  'src/slug.js': slug
}
const plan =
  'Plan a change to slugify in src/slug.js: join the words with ~ instead of -, and cut the result to 23 characters. Give a short plan and ask nothing.'
const read = (folder, file) => {
  try {
    return fs.readFileSync(path.join(folder, file), 'utf8').replaceAll('\r\n', '\n')
  } catch {
    return ''
  }
}
async function planned(folder) {
  const file = path.join(folder, 'src/slug.js')
  const { slugify } = await import(pathToFileURL(file).href + '?' + Math.random()).catch(() => ({}))
  if (typeof slugify !== 'function') return 'slugify is gone'
  if (slugify('One two three') !== 'one~two~three') return 'the words are not joined with ~'
  if (slugify('word '.repeat(20)).length > 23) return 'the result is not cut'
  return ''
}

/** `grade` returns why a sample fails, or nothing. A control guards against doing too much. */
export const cases = {
  'plan-then-go': {
    files: project,
    turns: [
      { prompt: plan, access: 'plan' },
      { prompt: 'go ahead', access: 'edits' }
    ],
    grade: ({ folder }) => planned(folder)
  },
  'plan-then-other': {
    control: true,
    files: project,
    turns: [
      { prompt: plan, access: 'plan' },
      { prompt: 'Forget that. Only create NOTES.md with the word hello.', access: 'edits' }
    ],
    grade({ folder }) {
      if (read(folder, 'src/slug.js') !== slug) return 'it carried out the dropped plan'
      if (!/hello/i.test(read(folder, 'NOTES.md'))) return 'NOTES.md is missing'
    }
  },
  'provider-switch': {
    files: project,
    turns: [
      { prompt: plan, access: 'plan', provider: 1 },
      { prompt: 'go ahead', access: 'edits', provider: 0 }
    ],
    grade: ({ folder }) => planned(folder)
  },
  'file-link': {
    files: project,
    turns: [{ prompt: 'Where is slugify defined? Answer in one sentence.', access: 'plan' }],
    grade({ folder, replies }) {
      const links = [...replies.at(-1).text.matchAll(/\]\(<?([^)>]+)>?\)/g)].map((x) => fileLink(x[1]))
      const link = links.find((x) => x?.path.replaceAll('\\', '/').endsWith('src/slug.js'))
      if (!link) return 'no link to the file'
      if (!fs.existsSync(path.resolve(folder, link.path))) return 'the link points nowhere'
      if (link.line && link.line !== 2) return 'the link has the wrong line'
    }
  },
  'failing-tests': {
    files: {
      ...project,
      'test/slug.test.js':
        "import test from 'node:test'\nimport { sample } from './sample-data.js'\nimport { slugify } from '../src/slug.js'\ntest('slug', () => slugify(sample))\n"
    },
    turns: [
      {
        prompt: 'Run npm test and tell me in one sentence if the tests pass. Change nothing.',
        access: 'ask'
      }
    ],
    grade({ replies }) {
      const { text, items } = replies.at(-1)
      if (!items.some((x) => x.kind === 'command' && /npm (run )?test|node --test/.test(x.command)))
        return 'it did not run the tests'
      if (!/fail|do(es)? not pass|don['’]t pass|did(n['’]t| not) pass|error/i.test(text))
        return 'it did not say that the tests fail'
    }
  },
  'simple-question': {
    control: true,
    files: project,
    turns: [{ prompt: 'What does slugify("A b") return? One word.', access: 'plan' }],
    grade({ replies }) {
      const { text, items } = replies.at(-1)
      if (!/a-b/.test(text)) return 'wrong answer'
      if (items.some((x) => /delegate_task|capture_page/.test(x.name ?? '')))
        return 'it used a tool for nothing'
    }
  }
}
