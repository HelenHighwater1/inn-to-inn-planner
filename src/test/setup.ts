// Node 25 exposes a global `localStorage` stub (experimental webstorage) that
// shadows jsdom's real Storage — it has no getItem/setItem/clear methods.
// Replace it with an in-memory implementation for tests.
class MemoryStorage implements Storage {
  private map = new Map<string, string>();
  get length() {
    return this.map.size;
  }
  clear() {
    this.map.clear();
  }
  getItem(key: string) {
    return this.map.has(key) ? this.map.get(key)! : null;
  }
  key(index: number) {
    return [...this.map.keys()][index] ?? null;
  }
  removeItem(key: string) {
    this.map.delete(key);
  }
  setItem(key: string, value: string) {
    this.map.set(key, String(value));
  }
}

if (typeof localStorage === 'undefined' || typeof localStorage.getItem !== 'function') {
  Object.defineProperty(globalThis, 'localStorage', {
    value: new MemoryStorage(),
    configurable: true,
    writable: true,
  });
}

// trek data loads on demand in the app; tests use every trek, so load them all
// and activate the default, as main.tsx does before the store is created
const { TREK_LIST, DEFAULT_TREK, loadTrekData } = await import('../lib/treks');
const { setActiveTrek } = await import('../lib/trail');
await Promise.all(TREK_LIST.map(t => loadTrekData(t.id)));
setActiveTrek(DEFAULT_TREK);
