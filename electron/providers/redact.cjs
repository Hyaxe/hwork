/**
 * Removes secrets from provider events. A secret can arrive split across deltas, so text that could
 * be the start of one is held until the next delta, item update or the end of the turn.
 */
function redactor(secrets, emit) {
  if (!secrets.length) return emit
  const held = new Map()
  const clean = (text) =>
    secrets.reduce((value, secret) => value.replaceAll(secret, '[redacted]'), text)
  function partial(text) {
    for (
      let size = Math.min(text.length, Math.max(...secrets.map((s) => s.length)) - 1);
      size > 0;
      size--
    )
      if (secrets.some((secret) => secret.startsWith(text.slice(-size)))) return size
    return 0
  }
  function release(item) {
    const text = held.get(item)
    held.delete(item)
    if (text) emit({ event: 'delta', item, text })
  }
  return (event) => {
    if (event.event === 'delta' && typeof event.text === 'string') {
      const text = clean((held.get(event.item) || '') + event.text)
      const size = partial(text)
      held.set(event.item, size ? text.slice(-size) : '')
      const ready = size ? text.slice(0, -size) : text
      if (ready) emit({ ...event, text: ready })
      return
    }
    if (event.event === 'item') release(event.item?.id)
    if (event.event === 'complete') for (const item of [...held.keys()]) release(item)
    emit(JSON.parse(clean(JSON.stringify(event))))
  }
}
module.exports = { redactor }
