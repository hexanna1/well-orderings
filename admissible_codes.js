import {unpackRawPrincipal as unpackBuchholz1} from "./docs/notations/buchholz_1.js";
import {unpackRawPrincipal as unpackBuchholz} from "./docs/notations/buchholz.js";
import {unpackRawPrincipals as unpackEBOCF} from "./docs/notations/ebocf.js";
import {productLinks} from "./docs/table_ordinal_order.js";

// A source index identifies the level and argument of its raw principal.
function principalParts(name, count, primeIndex) {
  if (name === "ebocf") return unpackEBOCF(count, primeIndex);
  const unpack = name === "buchholz" ? unpackBuchholz : unpackBuchholz1;
  const levels = new Uint8Array(count + 1), args = new Uint32Array(count + 1);
  for (let i = 1; i <= count; i += 1) {
    [levels[i], args[i]] = unpack(i);
  }
  return {levels, args};
}

function principalKey(parts, index, ranks) {
  const level = parts.levels[index];
  const levelRank = parts.ordinalLevels ? ranks[level] - 1 : level;
  return levelRank * (ranks.length - 1) + ranks[parts.args[index]];
}

// Child codes are bounded by their source index. Order that smaller domain
// first, then order the primes by (level, argument) and their products by sum.
function rawRanks(maximum, primeIndex, parts, head) {
  if (maximum === 1) return Uint32Array.of(0, 1);
  const primes = primeIndex.primesUpTo(maximum);
  const children = rawRanks(primes.length, primeIndex, parts);
  const keys = new Float64Array(primes.length), order = new Uint32Array(primes.length);
  for (let i = 0; i < primes.length; i += 1) {
    keys[i] = principalKey(parts, i + 1, children);
    order[i] = i;
  }
  order.sort((a, b) => keys[a] - keys[b]);
  for (let i = 0; i < order.length; i += 1) order[i] = primes[order[i]];
  const links = productLinks(maximum, order, head);
  // Turn the circular list into its inverse permutation in place.
  let code = 1;
  for (let rank = 1; rank <= maximum; rank += 1) {
    const next = links[code];
    links[code] = rank;
    code = next;
  }
  return links;
}

// Guard 0 denotes an illegal code. Raw code 1 denotes zero and also serves
// as the lower bound for the empty support of zero.
function guardTable(bound, primeIndex, parts) {
  const {levels, args, ordinalLevels} = parts;
  const primes = primeIndex.primesUpTo(bound);
  const head = new Uint32Array(bound + 1), guards = new Uint32Array(bound + 1);
  const ranks = rawRanks(bound, primeIndex, parts, head);
  const keys = new Float64Array(primes.length + 1);
  const zeroLevel = ordinalLevels ? 1 : 0;

  function greater(a, b) { return ranks[a] > ranks[b] ? a : b; }

  function guardsBelow(level, code, targetRank) {
    while (code > 1) {
      const i = head[code], p = primes[i - 1];
      const order = ordinalLevels ? ranks[levels[i]] - ranks[level] : levels[i] - level;
      if (order < 0) break; // The remaining principals have no higher level.
      if (ranks[args[i]] >= targetRank) return false;
      // At equal levels legality already bounds the nested argument guards.
      if (order > 0 && !guardsBelow(level, args[i], targetRank)) return false;
      if (ordinalLevels && !guardsBelow(level, levels[i], targetRank)) return false;
      do { code /= p; } while (code % p === 0);
    }
    return true;
  }

  function principalGuard(i) {
    const level = levels[i], arg = args[i];
    const argGuard = guards[arg], levelGuard = ordinalLevels ? guards[level] : 1;
    if (!argGuard || !levelGuard) return 0;
    // Support at any level is contained in support at zero.
    if (arg !== 1 && ranks[argGuard] >= ranks[arg]) {
      if (level === zeroLevel || !guardsBelow(level, arg, ranks[arg])) return 0;
    }
    return greater(greater(arg, argGuard), levelGuard);
  }

  // Every argument and ordinal level has smaller raw code than its principal.
  // As each head becomes available, replace its prime value by its source index.
  guards[1] = 1;
  let index = 0;
  for (let n = 2; n <= bound; n += 1) {
    const p = head[n];
    if (p === n) {
      index += 1;
      head[n] = index;
      keys[index] = principalKey(parts, index, ranks);
      guards[n] = principalGuard(index);
    } else {
      head[n] = head[p];
      const a = guards[p], b = guards[n / p];
      if (a && b) guards[n] = greater(a, b);
    }
  }
  return {primes, head, ranks, keys, guards, greater, principalGuard};
}

// Bit n - rawStart is set precisely when n is admissible at level zero.
export function admissibleCodes(name, primeIndex, rawStart, rawEnd) {
  if (rawEnd === 1) return Uint8Array.of(1);
  const count = rawEnd === primeIndex.maximum
    ? primeIndex.maximumRank
    : primeIndex.primeIndex(primeIndex.previousPrime(rawEnd + 1));
  const parts = principalParts(name, count, primeIndex);
  parts.ordinalLevels = name === "ebocf";
  // All possible guards fit in this domain. Above it, a prime can only
  // occur as the largest natural prime factor, with multiplicity one.
  const bound = Math.max(2, Math.floor(Math.sqrt(rawEnd)), parts.ordinalLevels ? count : Math.ceil(count / 2));
  const {primes, head, ranks, keys, guards, greater, principalGuard} = guardTable(bound, primeIndex, parts);
  const bits = new Uint8Array(Math.ceil((rawEnd - rawStart + 1) / 8));
  const path = new Float64Array(32), ordered = new Float64Array(32);

  // Only ties at the leading principal need the candidate's full sorted sum.
  function exceedsGuard(guard, depth) {
    for (let i = 0; i < depth; i += 1) {
      const key = path[i];
      let j = i;
      while (j > 0 && ordered[j - 1] < key) {
        ordered[j] = ordered[j - 1];
        j -= 1;
      }
      ordered[j] = key;
    }
    for (let i = 0; i < depth; i += 1) {
      if (guard === 1) return true;
      const index = head[guard], key = keys[index];
      if (ordered[i] !== key) return ordered[i] > key;
      guard /= primes[index - 1];
    }
    return false;
  }

  // Doubling appends one finite unit. No guard can equal the original sum:
  // every guard has smaller raw code than its containing prime.
  function markPowersOfTwo(odd) {
    for (let n = odd; n <= rawEnd; n *= 2) {
      if (n < rawStart) continue;
      const offset = n - rawStart;
      bits[offset >>> 3] |= 1 << (offset & 7);
    }
  }

  // Descending natural prime factors visit every odd product exactly once.
  // Illegal factors disqualify a whole subtree. Otherwise only the maximum
  // guard and leading principal need to be carried to each child.
  function visit(n, last, top, guard, depth) {
    if (n < rawStart && Math.floor(rawEnd / n) * n < rawStart) return;
    const guardKey = keys[head[guard]];
    const admissible = n <= bound
      ? ranks[n] > ranks[guard]
      : top > guardKey || (top === guardKey && exceedsGuard(guard, depth));
    if (admissible) markPowersOfTwo(n);
    for (let i = 2; i <= last; i += 1) {
      const p = primes[i - 1], product = p * n;
      if (product > rawEnd) break;
      if (!guards[p]) continue;
      path[depth] = keys[i];
      visit(product, i, Math.max(top, keys[i]), greater(guard, guards[p]), depth + 1);
    }
  }

  markPowersOfTwo(1);
  for (let i = 2; i <= primes.length; i += 1) {
    const p = primes[i - 1];
    if (guards[p]) {
      path[0] = keys[i];
      visit(p, i, keys[i], guards[p], 1);
    }
  }
  let index = primes.length;
  for (const p of primeIndex.primesBetween(bound + 1, rawEnd)) {
    index += 1;
    if (p < rawStart && Math.floor(rawEnd / p) * p < rawStart) continue;
    const guard = principalGuard(index);
    if (!guard) continue;
    path[0] = principalKey(parts, index, ranks);
    visit(p, primes.length, path[0], guard, 1);
  }
  return bits;
}
