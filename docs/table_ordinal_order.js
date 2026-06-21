import {createSievedPrimeIndex} from "./natural_number_encoding.js";

function primesInOrdinalOrder(maximum, notation, ordinalCodes, primeIndex) {
  const primes = primeIndex.primesUpTo(maximum), primeCount = primes.length;
  // Each principal's child code is at most its prime's numeric index.
  const childOrder = orderProducts(primeCount, notation, ordinalCodes, primeIndex);
  if (notation.unpackRawPrincipal === undefined) {
    return childOrder.map((index) => primes[index - 1]);
  }

  const childRanks = new Uint32Array(primeCount + 1);
  for (let i = 0; i < childOrder.length; i += 1) childRanks[childOrder[i]] = i;
  const levels = new Uint32Array(primeCount + 1), args = new Uint32Array(primeCount + 1);
  const orderedIndices = new Uint32Array(primeCount);
  for (let index = 1; index <= primeCount; index += 1) {
    if (ordinalCodes === undefined) {
      const [level, arg] = notation.unpackRawPrincipal(index, primeIndex);
      levels[index] = level;
      args[index] = childRanks[arg];
    } else {
      levels[index] = childRanks[ordinalCodes.levels[index]];
      args[index] = childRanks[ordinalCodes.args[index]];
    }
    orderedIndices[index - 1] = index;
  }
  orderedIndices.sort((a, b) => levels[a] - levels[b] || args[a] - args[b]);
  return orderedIndices.map((index) => primes[index - 1]);
}

function orderProducts(maximum, notation, ordinalCodes, primeIndex, checkpoints) {
  if (maximum === 1) return Uint32Array.of(1);
  const primes = primesInOrdinalOrder(maximum, notation, ordinalCodes, primeIndex);
  let firstLeaf = 1;
  while (firstLeaf < primes.length) firstLeaf *= 2;

  // The minimum numeric prime in a subtree lets us skip it when even the
  // smallest prime cannot divide another product within the cutoff.
  const minimumPrimes = new Uint32Array(firstLeaf * 2).fill(0xffffffff);
  minimumPrimes.set(primes, firstLeaf);
  for (let node = firstLeaf - 1; node > 0; node -= 1) {
    minimumPrimes[node] = Math.min(minimumPrimes[2 * node], minimumPrimes[2 * node + 1]);
  }

  const ranksByCode = checkpoints === undefined ? undefined : new Uint32Array(maximum + 1);
  if (ranksByCode !== undefined) {
    for (let rank = 1; rank < checkpoints.length; rank += 1) ranksByCode[checkpoints[rank]] = rank;
  }
  const order = new Uint32Array(checkpoints === undefined ? maximum : checkpoints.length - 1);
  let next = 0;

  function visitProduct(product, primeEnd) {
    if (ranksByCode === undefined) order[next++] = product;
    else if (ranksByCode[product] !== 0) order[next++] = ranksByCode[product] - 1;
    if (primeEnd > 0 && product * minimumPrimes[1] <= maximum) {
      visitPrimes(product, primeEnd, 1, 0, firstLeaf);
    }
  }

  function visitPrimes(product, primeEnd, node, begin, end) {
    if (begin >= primeEnd || product * minimumPrimes[node] > maximum) return;
    if (node >= firstLeaf) {
      const prime = minimumPrimes[node];
      for (let nextProduct = product * prime; nextProduct <= maximum; nextProduct *= prime) {
        visitProduct(nextProduct, begin);
      }
    } else {
      const middle = Math.floor((begin + end) / 2);
      visitPrimes(product, primeEnd, 2 * node, begin, middle);
      visitPrimes(product, primeEnd, 2 * node + 1, middle, end);
    }
  }

  // A sum is ordered by its largest principal, that principal's coefficient,
  // then the remainder. Prime products follow the same order if the primes
  // are visited by principal, exponents increase, and the remainder uses only
  // earlier primes. Each bounded product is emitted once by unique factorization.
  visitProduct(1, primes.length);
  return order;
}

export function computeOrdinalRanks(notation, rowCount, checkpoints, primeIndex) {
  // The table's Cantor exponents are raw codes 1, ..., rowCount.
  // The collapsing encoders use the admissible raw codes as their arguments.
  const maximum = checkpoints === undefined ? rowCount : checkpoints[checkpoints.length - 1];
  if (maximum > primeIndex.maximum) primeIndex = createSievedPrimeIndex(maximum);
  const ordinalCodes = notation.unpackRawPrincipals?.(
    primeIndex.primeIndex(primeIndex.previousPrime(maximum + 1)), primeIndex,
  );
  const order = orderProducts(maximum, notation, ordinalCodes, primeIndex, checkpoints);
  if (checkpoints === undefined) {
    for (let index = 0; index < order.length; index += 1) order[index] -= 1;
  }
  return order;
}
