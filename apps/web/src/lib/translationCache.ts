const entries = new Map<
  string,
  { text: string; expires: number; timer: ReturnType<typeof setTimeout> }
>();
const lifetime = 30 * 60_000;

function forget(key: string) {
  const entry = entries.get(key);
  if (entry) clearTimeout(entry.timer);
  entries.delete(key);
}

export function cachedTranslation(key: string) {
  const entry = entries.get(key);
  if (entry && entry.expires > Date.now()) return entry.text;
  forget(key);
  return "";
}

export function saveTranslation(key: string, text: string) {
  forget(key);
  const oldest = entries.keys().next();
  if (entries.size >= 32 && !oldest.done) forget(oldest.value);
  entries.set(key, {
    text,
    expires: Date.now() + lifetime,
    timer: setTimeout(() => forget(key), lifetime),
  });
}
