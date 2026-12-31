export type Question = {
  title: string
  detail?: string
  code?: string
  confirm: string
  tone?: 'default' | 'danger'
}

/** Questions the runtime does not raise itself, such as a multi-line paste. */
export class Asker {
  question = $state<Question | null>(null)
  #resolve: ((ok: boolean) => void) | undefined

  ask = (question: Question) => {
    this.answer(false)
    this.question = question
    return new Promise<boolean>((resolve) => (this.#resolve = resolve))
  }
  answer = (ok: boolean) => {
    const resolve = this.#resolve
    this.#resolve = undefined
    this.question = null
    resolve?.(ok)
  }
}
