/**
 * The few Redis commands the server uses. `upstashStore` talks to a hosted Upstash Redis
 * database over its REST API (what Vercel's "Upstash for Redis" integration sets up);
 * `memoryStore` keeps everything in memory for tests and local runs.
 *
 * set(key, value, { nx, ex }) returns "OK", or null when `nx` is set and the key already exists.
 */
export function upstashStore(url, token) {
  async function cmd(...args) {
    const res = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify(args),
    });
    const json = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
    if (json.error) throw new Error(`Store: ${json.error}`);
    return json.result;
  }
  return {
    get: (key) => cmd('GET', key),
    set: (key, value, { nx = false, ex } = {}) =>
      cmd('SET', key, value, ...(nx ? ['NX'] : []), ...(ex ? ['EX', ex] : [])),
    del: (key) => cmd('DEL', key),
    incr: (key) => cmd('INCR', key),
    expire: (key, seconds) => cmd('EXPIRE', key, seconds),
    sadd: (key, member) => cmd('SADD', key, member),
    srem: (key, member) => cmd('SREM', key, member),
    smembers: (key) => cmd('SMEMBERS', key),
  };
}

export function memoryStore(clock = () => Date.now()) {
  const data = new Map();
  const expires = new Map();
  const live = (key) => {
    const at = expires.get(key);
    if (at !== undefined && clock() >= at) {
      data.delete(key);
      expires.delete(key);
    }
    return data.get(key);
  };
  const setOf = (key) => {
    let set = live(key);
    if (!(set instanceof Set)) data.set(key, (set = new Set()));
    return set;
  };
  return {
    async get(key) {
      const value = live(key);
      return value === undefined ? null : value;
    },
    async set(key, value, { nx = false, ex } = {}) {
      if (nx && live(key) !== undefined) return null;
      data.set(key, String(value));
      if (ex) expires.set(key, clock() + ex * 1000);
      else expires.delete(key);
      return 'OK';
    },
    async del(key) {
      const had = live(key) !== undefined;
      data.delete(key);
      expires.delete(key);
      return had ? 1 : 0;
    },
    async incr(key) {
      const next = Number(live(key) ?? 0) + 1;
      data.set(key, String(next));
      return next;
    },
    async expire(key, seconds) {
      if (live(key) === undefined) return 0;
      expires.set(key, clock() + seconds * 1000);
      return 1;
    },
    async sadd(key, member) {
      const set = setOf(key);
      const had = set.has(member);
      set.add(member);
      return had ? 0 : 1;
    },
    async srem(key, member) {
      const set = live(key);
      return set instanceof Set && set.delete(member) ? 1 : 0;
    },
    async smembers(key) {
      const set = live(key);
      return set instanceof Set ? [...set] : [];
    },
  };
}
