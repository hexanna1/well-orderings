const ZERO = 1, FACTOR_BLOCK_SIZE = 128;

// A scan visits adjacent raw codes in either direction. Sieve just the distinct
// prime divisors in a small block, keeping the arrays for the next block.
function blockFactorizer(primeIndex) {
  const remaining = new Uint32Array(FACTOR_BLOCK_SIZE);
  const factors = Array.from({length: FACTOR_BLOCK_SIZE}, () => []);
  let start = 0;
  return (code) => {
    if (start && code >= start && code < start + FACTOR_BLOCK_SIZE) return factors[code - start];
    start = Math.floor((code - 1) / FACTOR_BLOCK_SIZE) * FACTOR_BLOCK_SIZE + 1;
    const end = Math.min(start + FACTOR_BLOCK_SIZE, primeIndex.maximum + 1);
    const size = end - start;
    for (let i = 0; i < size; i += 1) {
      remaining[i] = start + i;
      factors[i].length = 0;
    }
    for (const p of primeIndex.basePrimes) {
      if (p * p >= end) break;
      const first = Math.max(p * p, Math.ceil(start / p) * p);
      for (let i = first - start; i < size; i += p) {
        factors[i].push(p);
        do { remaining[i] /= p; } while (remaining[i] % p === 0);
      }
    }
    for (let i = 0; i < size; i += 1) {
      if (remaining[i] > 1) factors[i].push(remaining[i]);
    }
    return factors[code - start];
  };
}

// An odd slot count spreads prime keys over the table. Collisions only discard cached work.
function memoizeByCode(compute) {
  const capacity = 8_191;
  const keys = new Uint32Array(capacity), values = new Array(capacity);
  return (code) => {
    const slot = code % capacity;
    if (keys[slot] === code) return values[slot];
    const value = compute(code);
    keys[slot] = code;
    values[slot] = value;
    return value;
  };
}

export function createAdmissibilityScanner(unpackPrincipal, primeIndex, ordinalLevels = false) {
  const zeroLevel = ordinalLevels ? ZERO : 0;
  const compareLevels = ordinalLevels ? compareCodes : (a, b) => a - b;
  const illegal = {head: 0, guard: 0};
  const factors = blockFactorizer(primeIndex);

  function comparePrimes(left, right) {
    if (left === right) return 0;
    const a = principal(left), b = principal(right);
    return compareLevels(a.level, b.level) || compareCodes(a.arg, b.arg);
  }

  // A sum is a descending list of principal factors. Strip exactly one copy
  // of a common leading factor so that multiplicities still break ties.
  function compareCodes(left, right) {
    while (left !== right) {
      if (left === ZERO) return -1;
      if (right === ZERO) return 1;
      const a = summary(left).head, b = summary(right).head;
      if (a !== b) return comparePrimes(a, b);
      left /= a;
      right /= b;
    }
    return 0;
  }

  function greater(a, b) { return compareCodes(a, b) < 0 ? b : a; }

  // All the constituent principals are legal. At equal levels this already
  // bounds the nested argument guards. Lower levels contribute nothing.
  function guardsBelow(level, code, bound) {
    if (code === ZERO) return true;
    if (level === zeroLevel) return compareCodes(summary(code).guard, bound) < 0;
    while (code !== ZERO) {
      const p = summary(code).head, item = principal(p);
      const order = compareLevels(item.level, level);
      if (order < 0) return true;
      if (compareCodes(item.arg, bound) >= 0) return false;
      if (order > 0 && !guardsBelow(level, item.arg, bound)) return false;
      if (ordinalLevels && !guardsBelow(level, item.level, bound)) return false;
      do { code /= p; } while (code % p === 0);
    }
    return true;
  }

  const principal = memoizeByCode((prime) => {
    const [level, arg] = unpackPrincipal(primeIndex.primeIndex(prime), primeIndex);
    const argGuard = summary(arg).guard;
    if (!argGuard) return illegal;
    const levelGuard = ordinalLevels ? summary(level).guard : ZERO;
    if (!levelGuard || !guardsBelow(level, arg, arg)) return illegal;
    return {level, arg, guard: greater(greater(arg, argGuard), levelGuard)};
  });

  // Only the leading prime and the greatest level-zero guard are needed.
  // Raw code 1 (zero) doubles as the bound for empty support. Guard 0 means illegal.
  function summarize(primes) {
    let head = 0, guard = ZERO;
    for (const p of primes) {
      const item = principal(p);
      if (!item.guard) return illegal;
      if (!head || comparePrimes(p, head) > 0) head = p;
      guard = greater(guard, item.guard);
    }
    return {head, guard};
  }

  const summary = memoizeByCode((code) => {
    const parts = [];
    for (const p of primeIndex.basePrimes) {
      if (p * p > code) break;
      if (code % p !== 0) continue;
      parts.push(p);
      do { code /= p; } while (code % p === 0);
    }
    if (code > 1) parts.push(code);
    return summarize(parts);
  });

  return (code) => {
    const {head, guard} = summarize(factors(code));
    if (!guard) return false;
    if (guard === ZERO) return true;
    const other = summary(guard).head;
    return head === other ? compareCodes(code / head, guard / head) > 0 : comparePrimes(head, other) > 0;
  };
}
