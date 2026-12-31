const { randomUUID } = require('node:crypto')
const { readUsage, redeemReset, probed } = require('./usage.cjs')

const fresh = 4 * 60000

/**
 * Keeps the usage strip filled without a turn. A window asks for a refresh when it opens and while it
 * is visible, so nothing runs in the background when nobody is looking.
 */
function createLimits({ config, analytics, changed, read = readUsage, redeem = redeemReset }) {
  const state = new Map()
  let running
  const enabled = (index) => {
    const profile = config()[index]
    return profile.exe && !profile.disabled ? profile.exe : ''
  }
  async function probe(index, exe) {
    state.set(index, { exe, at: Date.now(), status: 'checking' })
    let status = 'unavailable'
    try {
      const { windows, ...account } = await read(exe, index)
      if (enabled(index) !== exe) return state.delete(index)
      analytics.setLimits(index, windows, account)
      status = 'ready'
    } catch {}
    state.set(index, { exe, at: Date.now(), status })
    changed()
  }
  /** CLIs start one after the other to keep the memory peak low. */
  async function refresh(force) {
    if (running) return running
    running = (async () => {
      for (const index of probed) {
        const exe = enabled(index)
        const last = state.get(index)
        if (exe && (force || last?.exe !== exe || Date.now() - last.at > fresh)) await probe(index, exe)
      }
    })()
    try {
      await running
    } finally {
      running = null
    }
  }
  let spending
  const keys = new Map()
  /** Keeps its key until Codex says what happened, so a lost answer cannot cost two resets. */
  async function spend(index) {
    const exe = enabled(index)
    if (!exe) throw Error('Turn this provider on first.')
    if (spending) throw Error('A reset is already being used.')
    if (!keys.has(exe)) keys.set(exe, randomUUID())
    spending = true
    try {
      const outcome = await redeem(exe, keys.get(exe))
      keys.delete(exe)
      await running
      await probe(index, exe)
      return outcome
    } finally {
      spending = false
    }
  }
  return {
    refresh,
    redeem: spend,
    status: () =>
      config().map((_, index) =>
        !enabled(index)
          ? 'off'
          : probed.includes(index)
            ? (state.get(index)?.status ?? 'checking')
            : 'none'
      )
  }
}
module.exports = { createLimits }
