import {createAdmissibilityScanner} from "./admissibility_scanner.js";

const HEADER_SIZE = 16, CACHE_LIMIT = 512;

export function cacheIntegerValue(cache, key, value) {
  if (cache.size >= CACHE_LIMIT && !cache.has(key)) cache.delete(cache.keys().next().value);
  cache.set(key, value);
  return value;
}

export function boundedMultiplyPower(product, base, exponent, maximum) {
  let result = product, factor = base, remaining = exponent;
  while (remaining > 0) {
    if (remaining % 2 === 1) {
      if (result > Math.floor(maximum / factor)) return null;
      result *= factor;
    }
    remaining = Math.floor(remaining / 2);
    if (remaining > 0) {
      if (factor > Math.floor(maximum / factor)) return null;
      factor *= factor;
    }
  }
  return result;
}

export function boundedPrimePowerProduct(product, index, exponent, primeIndex, maximum = primeIndex.maximum) {
  if (product === null || !Number.isSafeInteger(index) || index < 1 || index > primeIndex.maximumRank) return null;
  if (index > primeIndex.basePrimes.length && index > primeIndex.rankBound(Math.floor(maximum / product))) return null;
  return boundedMultiplyPower(product, primeIndex.primeAtIndex(index), exponent, maximum);
}

// Each recursive child code is at most its enclosing prime's index. A
// product bounded by n can therefore use only child codes up to π(n).
export function createBoundedCode(primeIndex, compute, {cache = new WeakMap(), normalize = (x) => x} = {}) {
  function encode(input, maximum) {
    if (maximum < 1) return null;
    const value = normalize(input), cached = cache.get(value);
    if (cached !== undefined) return cached <= maximum ? cached : null;
    const bound = primeIndex.rankBound(maximum);
    const result = compute(value, (child) => encode(child, bound), maximum);
    // A tighter limit can reject an otherwise representable ordinal.
    if (result !== null || maximum === primeIndex.maximum) cache.set(value, result);
    return result;
  }
  return (value) => encode(value, primeIndex.maximum);
}

// The small-prime sieve repeats after one product of the primes in odd
// slots. A sliding 32-bit window gives the word starting at each phase.
function sieveMasks(primes) {
  const period = primes.reduce((a, b) => a * b);
  const prime = new Uint8Array(period + 31).fill(1);
  for (const p of primes) {
    for (let i = p >> 1; i < prime.length; i += p) prime[i] = 0;
  }
  const masks = new Uint32Array(period);
  let word = 0;
  for (let i = prime.length - 1; i >= 0; i -= 1) {
    word = (word << 1) | prime[i];
    if (i < period) masks[i] = word;
  }
  return masks;
}

const SIEVE_PRIMES = [3, 5, 7, 11, 13];
const smallPrimeMasks = sieveMasks(SIEVE_PRIMES);

export class PrimeIndex {
  constructor(maximum, blockSize, counts) {
    this.maximum = maximum;
    this.blockSize = blockSize;
    this.counts = counts;
    this.maximumRank = counts[counts.length - 1];
    const root = Math.floor(Math.sqrt(maximum));
    this.basePrimes = this.#smallPrimes(root);
    this.baseRanks = new Uint16Array(root + 1);
    this.basePrimes.forEach((p, index) => { this.baseRanks[p] = index + 1; });
    this.blockCache = new Map();
    this.factorCache = new Map();
  }

  #smallPrimes(limit) {
    const prime = new Uint8Array(limit + 1);
    prime.fill(1, 2);
    for (let p = 2; p * p <= limit; p += 1) {
      if (!prime[p]) continue;
      for (let multiple = p * p; multiple <= limit; multiple += p) { prime[multiple] = 0; }
    }
    const result = [];
    for (let p = 2; p <= limit; p += 1) { if (prime[p]) result.push(p); }
    return result;
  }

  // Keep sorted offsets. A prime's rank is its position plus the count before
  // the block, and selection within a block is a single array access.
  #block(blockIndex) {
    const cached = this.blockCache.get(blockIndex);
    if (cached !== undefined) return cached;
    const start = blockIndex * this.blockSize, end = Math.min(this.maximum + 1, start + this.blockSize);
    const firstOdd = start + 1 - start % 2, firstSlot = (firstOdd - 1) / 2;
    const size = Math.ceil((end - firstOdd) / 2);
    const words = new Uint32Array(Math.ceil(size / 32));
    const includesSmallPrimes = firstOdd <= SIEVE_PRIMES.at(-1);
    if (includesSmallPrimes) {
      words.fill(0xffffffff);
      if (firstOdd === 1) words[0] &= ~1;
    } else {
      const phase = firstSlot % smallPrimeMasks.length;
      for (let i = 0; i < words.length; i += 1) {
        words[i] = smallPrimeMasks[(phase + 32 * i) % smallPrimeMasks.length];
      }
    }
    if (size % 32) words[words.length - 1] &= (1 << (size % 32)) - 1;

    const startIndex = includesSmallPrimes ? 1 : SIEVE_PRIMES.length + 1;
    for (let i = startIndex; i < this.basePrimes.length; i += 1) {
      const p = this.basePrimes[i], square = p * p;
      if (square >= end) break;
      // An odd multiple occupies slot floor(p/2) mod p. Count back from
      // p - 1 = 2 * floor(p/2) to keep the remainder nonnegative.
      let offset = square >= firstOdd ? (square - firstOdd) / 2 : p - 1 - ((firstSlot + (p >> 1)) % p);
      for (; offset < size; offset += p) words[offset >>> 5] &= ~(1 << (offset & 31));
    }

    const OffsetArray = this.blockSize <= 65536 ? Uint16Array : Uint32Array;
    const offsets = new OffsetArray(this.counts[blockIndex + 1] - this.counts[blockIndex]);
    let count = 0;
    if (start <= 2 && end > 2) offsets[count++] = 2 - start;
    for (let i = 0; i < words.length; i += 1) {
      for (let word = words[i]; word; word &= word - 1) {
        const bit = 31 - Math.clz32(word & -word);
        offsets[count++] = firstOdd - start + 2 * (32 * i + bit);
      }
    }
    if (this.blockCache.size >= 1024) this.blockCache.delete(this.blockCache.keys().next().value);
    this.blockCache.set(blockIndex, offsets);
    return offsets;
  }

  #lowerBound(values, target) {
    let low = 0, high = values.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (values[middle] < target) low = middle + 1;
      else high = middle;
    }
    return low;
  }

  #knownPrime(n) {
    if (n < this.baseRanks.length) return this.baseRanks[n] !== 0;
    const block = this.blockCache.get(Math.floor(n / this.blockSize));
    if (!block) return false;
    const offset = n % this.blockSize;
    return block[this.#lowerBound(block, offset)] === offset;
  }

  factorize(n) {
    const cached = this.factorCache.get(n);
    if (cached !== undefined) return cached;
    // Lookup has often just selected this prime from a sieved block.
    if (this.#knownPrime(n)) {
      return cacheIntegerValue(this.factorCache, n, Object.freeze([Object.freeze([n, 1])]));
    }
    const factors = [];
    let remainder = n;
    for (const p of this.basePrimes) {
      if (p * p > remainder) break;
      if (remainder % p !== 0) continue;
      let exponent = 0;
      do {
        remainder /= p;
        exponent += 1;
      } while (remainder % p === 0);
      factors.push(Object.freeze([p, exponent]));
    }
    if (remainder > 1) factors.push(Object.freeze([remainder, 1]));
    return cacheIntegerValue(this.factorCache, n, Object.freeze(factors));
  }

  primeIndex(prime) {
    if (prime < this.baseRanks.length) return this.baseRanks[prime];
    const block = Math.floor(prime / this.blockSize);
    return this.counts[block] + this.#lowerBound(this.#block(block), prime % this.blockSize) + 1;
  }

  // Bound π(n) without opening a sieve block. Use exact counts for small n.
  rankBound(n) {
    if (n < this.baseRanks.length) return this.#lowerBound(this.basePrimes, n + 1);
    return this.counts[Math.floor(n / this.blockSize) + 1];
  }

  primeAtIndex(index) {
    if (index <= this.basePrimes.length) return this.basePrimes[index - 1];
    const block = this.#lowerBound(this.counts, index) - 1;
    return block * this.blockSize + this.#block(block)[index - this.counts[block] - 1];
  }

  *primesBetween(start, end) {
    for (let block = Math.floor(start / this.blockSize); block * this.blockSize <= end; block += 1) {
      const base = block * this.blockSize;
      const offsets = this.#block(block);
      for (let i = this.#lowerBound(offsets, start - base); i < offsets.length; i += 1) {
        const prime = base + offsets[i];
        if (prime > end) return;
        yield prime;
      }
    }
  }

  primesUpTo(maximum) {
    const block = Math.floor(maximum / this.blockSize);
    const count = this.counts[block] + this.#lowerBound(this.#block(block), maximum % this.blockSize + 1);
    const primes = maximum <= 0xffffffff ? new Uint32Array(count) : new Float64Array(count);
    let index = 0;
    for (const prime of this.primesBetween(2, maximum)) primes[index++] = prime;
    return primes;
  }

  previousPrime(n) {
    for (let block = Math.floor((n - 1) / this.blockSize); block >= 0; block -= 1) {
      const base = block * this.blockSize, offsets = this.#block(block);
      const index = this.#lowerBound(offsets, n - base);
      if (index > 0) return base + offsets[index - 1];
    }
    return null;
  }

  nextPrime(n) {
    for (let block = Math.floor(n / this.blockSize); block < this.counts.length - 1; block += 1) {
      const base = block * this.blockSize, offsets = this.#block(block);
      const index = this.#lowerBound(offsets, n + 1 - base);
      if (index < offsets.length) return base + offsets[index];
    }
    return null;
  }
}

export function createSievedPrimeIndex(maximum, blockSize = 32768) {
  const prime = new Uint8Array(maximum + 1);
  prime.fill(1, 2);
  for (let p = 2; p * p <= maximum; p += 1) {
    if (!prime[p]) continue;
    for (let multiple = p * p; multiple <= maximum; multiple += p) { prime[multiple] = 0; }
  }

  const blockCount = Math.floor(maximum / blockSize) + 1, counts = new Uint32Array(blockCount + 1);
  for (let blockIndex = 0; blockIndex < blockCount; blockIndex += 1) {
    const start = blockIndex * blockSize, end = Math.min(maximum + 1, start + blockSize);
    let count = counts[blockIndex];
    for (let value = start; value < end; value += 1) { count += prime[value]; }
    counts[blockIndex + 1] = count;
  }
  return new PrimeIndex(maximum, blockSize, counts);
}

export function decodePrimeIndexData(buffer) {
  const view = new DataView(buffer), maximum = Number(view.getBigUint64(4, true));
  const blockSize = view.getUint32(12, true), count = (buffer.byteLength - HEADER_SIZE) / 2 + 1;
  const counts = new Uint32Array(count);
  for (let index = 1; index < count; index += 1) {
    const offset = HEADER_SIZE + index - 1;
    counts[index] = counts[index - 1] + view.getUint8(offset) + 256 * view.getUint8(offset + count - 1);
  }
  return new PrimeIndex(maximum, blockSize, counts);
}

export function decodeAdmissibleData(buffer) {
  const bytes = new Uint8Array(buffer), view = new DataView(buffer);
  const maximumRank = view.getUint32(4, true), segmentCount = view.getUint32(8, true);
  const checkpointCount = view.getUint32(12, true);

  const checkpoints = new Uint32Array(checkpointCount), segments = [];
  let offset = HEADER_SIZE, checkpointOffset = 0;
  for (let segmentIndex = 0; segmentIndex < segmentCount; segmentIndex += 1) {
    const startRank = view.getUint32(offset, true), stride = view.getUint32(offset + 4, true);
    const count = view.getUint32(offset + 8, true), base = view.getUint32(offset + 12, true);
    let code = view.getUint32(offset + 16, true);
    offset += 20;
    segments.push(Object.freeze({startRank, stride, checkpointOffset}));
    checkpoints[checkpointOffset++] = code;
    for (let i = 1; i < count; i += 1) {
      const residual = bytes[offset++];
      if (residual === 255) {
        code = view.getUint32(offset, true);
        offset += 4;
      } else {
        code += base + residual;
      }
      checkpoints[checkpointOffset++] = code;
    }
  }
  return Object.freeze({maximumRank, segments: Object.freeze(segments), checkpoints});
}

export async function fetchData(filename, decode) {
  const response = await fetch(`./data/${filename}`);
  if (!response.ok) throw new Error(`Could not fetch ./data/${filename}`);
  const stream = response.body.pipeThrough(new DecompressionStream("gzip"));
  return decode(await new Response(stream).arrayBuffer());
}

export function loadPrimeIndex() {
  return fetchData("indexes/prime_index.bin.gz", decodePrimeIndexData);
}

export function loadAdmissibleData(name) {
  return fetchData(`indexes/${name}_admissible.bin.gz`, decodeAdmissibleData);
}

export function createAdmissibleIndex(data, primeIndex, rawDecode, unpackPrincipal, ordinalLevels = false) {
  const {segments, checkpoints} = data;
  // Nearby integers interleave prime factors near n/k for different small k.
  // Save a position per checkpoint interval. Collisions only cost a rescan.
  const ranks = new Uint32Array(4096), codes = new Uint32Array(ranks.length);

  function remember(index, rank, code) {
    const slot = index % ranks.length;
    ranks[slot] = rank;
    codes[slot] = code;
  }

  // Every composite has a small factor. Remember its raw argument directly.
  const smallCodes = new Uint32Array(primeIndex.basePrimes.length + 1);
  let scan;

  function isAdmissibleCode(code) {
    scan ??= createAdmissibilityScanner(unpackPrincipal, primeIndex, ordinalLevels);
    return scan(code);
  }

  function floorByRank(rank) {
    const segment = segments.findLast((segment) => segment.startRank <= rank);
    const offset = Math.floor((rank - segment.startRank) / segment.stride);
    return Math.min(segment.checkpointOffset + offset, checkpoints.length - 1);
  }

  function floorByCode(code, end) {
    let low = 0, high = end + 1;
    while (low + 1 < high) {
      const middle = Math.floor((low + high) / 2);
      if (checkpoints[middle] <= code) low = middle;
      else high = middle;
    }
    return low;
  }

  // Checkpoints accelerate the search. The prime index determines the domain.
  const coveredRank = Math.min(data.maximumRank, primeIndex.maximumRank);
  const end = floorByCode(primeIndex.maximum, floorByRank(coveredRank));

  function checkpoint(index) {
    const segment = segments.findLast((segment) => segment.checkpointOffset <= index);
    return {
      rank: segment.startRank + (index - segment.checkpointOffset) * segment.stride,
      code: checkpoints[index],
    };
  }

  // Start at the closest checkpoint or saved position, in either direction.
  function nearest(target, field, index) {
    let best = checkpoint(index);
    if (best[field] === target) return best;
    if (index < end) {
      const upper = checkpoint(index + 1);
      if (upper[field] - target < target - best[field]) best = upper;
    }
    const slot = index % ranks.length;
    if (!ranks[slot]) return best;
    const last = {rank: ranks[slot], code: codes[slot]};
    return Math.abs(last[field] - target) < Math.abs(best[field] - target) ? last : best;
  }

  function unrank(target) {
    if (target < smallCodes.length && smallCodes[target]) return rawDecode(smallCodes[target]);
    const index = Math.min(floorByRank(target), end);
    let {rank, code} = nearest(target, "rank", index);
    const step = Math.sign(target - rank);
    while (rank !== target) {
      code += step;
      if (isAdmissibleCode(code)) rank += step;
    }
    remember(index, rank, code);
    if (rank < smallCodes.length) smallCodes[rank] = code;
    return rawDecode(code);
  }

  // The enclosing legal psi term guarantees that its argument is admissible.
  function rankOfAdmissible(target) {
    if (target === null) return null;
    const index = floorByCode(target, end);
    let {rank, code} = nearest(target, "code", index);
    const step = Math.sign(target - code);
    while (code !== target) {
      if (step > 0 && rank === primeIndex.maximumRank) return null;
      code += step;
      if (code === target || isAdmissibleCode(code)) rank += step;
    }
    remember(index, rank, code);
    return rank;
  }

  return {unrank, rankOfAdmissible};
}
