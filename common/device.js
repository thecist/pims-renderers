// Only notes explicitly created on this device are stored here. Remote text,
// provider credentials and PIMS sessions never enter the device notebook.
const prefix = 'pims.device.note.';
export const keyOf = (id) => prefix + id;
export function localNote(value = '') {
  return { local: true, id: crypto.randomUUID(), value, stamp: 0 };
}
export function list() {
  const notes = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (!k?.startsWith(prefix)) continue;
    try {
      const { id, value, stamp } = JSON.parse(localStorage.getItem(k));
      if (k === keyOf(id) && typeof value === 'string' && Number.isFinite(stamp))
        notes.push({ local: true, id, value, stamp });
    } catch {
      /* Leave any damaged record untouched. */
    }
  }
  return notes.sort((a, b) => b.stamp - a.stamp);
}
export function persist(note, value) {
  if (!note.local) throw Error('This is a PIMS page.');
  const key = keyOf(note.id);
  const stored = JSON.parse(localStorage.getItem(key));
  if (stored && stored.stamp !== note.stamp && stored.value !== value) {
    throw Error('This note changed in another window. Save your work as a new device copy.');
  }
  const stamp = Math.max(Date.now(), note.stamp + 1);
  localStorage.setItem(key, JSON.stringify({ id: note.id, value, stamp }));
  Object.assign(note, { value, stamp });
}
