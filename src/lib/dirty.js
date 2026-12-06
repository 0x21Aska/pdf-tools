// Tiny cross-tab dirty tracker (avoids prop-drilling into lazy tabs).
const flags = { compress: false, merge: false, split: false }
const listeners = new Set()

export function setDirty(tab, value) {
  flags[tab] = !!value
  listeners.forEach((fn) => fn({ ...flags }))
}

export function isDirty(tab) {
  return !!flags[tab]
}

export function subscribe(fn) {
  listeners.add(fn)
  return () => listeners.delete(fn)
}
