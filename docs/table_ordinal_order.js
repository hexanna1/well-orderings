import {createSievedPrimeIndex} from "./natural_number_encoding.js";

// In ordinal order, a product is its descending list of prime factors, with
// repetitions. Start with the empty list (1) and insert factors from greatest
// to least. Appending p to a present k makes kp its first child, just before
// any extensions by greater factors. Ascending k also visits powers of p.
// Each product has a unique parent obtained by deleting its least factor.
export function productLinks(maximum, primes, head, greatestChild) {
  const next = new Uint32Array(maximum + 1);
  next[1] = 1; // Circular list, with 0 reserved for products not yet inserted.
  for (let i = primes.length - 1; i >= 0; i -= 1) {
    const p = primes[i], limit = Math.floor(maximum / p);
    for (let k = 1; k <= limit; k += 1) {
      if (!next[k]) continue;
      const product = k * p;
      next[product] = next[k];
      next[k] = product;
      if (head) head[product] = head[k] || p;
      if (greatestChild) greatestChild[product] = Math.max(greatestChild[k], greatestChild[p]);
    }
  }
  return next;
}

function sequence(next) {
  const order = new Uint32Array(next.length - 1);
  let code = 1;
  for (let i = 0; i < order.length; i += 1) {
    order[i] = code;
    code = next[code];
  }
  return order;
}

function ranks(order) {
  const result = new Uint32Array(order.length + 1);
  for (let i = 0; i < order.length; i += 1) result[order[i]] = i + 1;
  return result;
}

// A preferred Veblen principal exceeds every constituent of its arguments.
// Place each new row after its greatest such child, before the first later
// child with a greater lexicographic key. Within that gap all arguments are
// smaller than both principals, so lexicographic order suffices. The finite
// tail repair preserves this order among rows with the same higher entries.
function mergeVeblenRows(links, greatestChild, children, childRank) {
  const count = children.length;
  const first = new Uint32Array(count + 2), last = new Uint32Array(count + 2);
  const successor = new Uint32Array(count + 2);

  // As we scan in key order, skip children whose keys we have already passed.
  function nextUnseen(rank) {
    while (successor[rank]) {
      const next = successor[rank];
      successor[rank] = successor[next] || next;
      rank = successor[rank];
    }
    return rank;
  }

  let code = 1;
  do {
    const next = links[code];
    if (code <= count) {
      const rank = childRank[code];
      successor[rank] = rank + 1;
    } else {
      // Reuse the consumed links to keep each gap in key order.
      const gap = nextUnseen(greatestChild[code] + 1);
      if (last[gap]) links[last[gap]] = code;
      else first[gap] = code;
      last[gap] = code;
      links[code] = 0;
    }
    code = next;
  } while (code !== 1);

  const order = new Uint32Array(links.length - 1);
  let index = 0;
  for (let rank = 1; rank <= count + 1; rank += 1) {
    for (let row = first[rank]; row; row = links[row]) order[index++] = row;
    if (rank <= count) order[index++] = children[rank - 1];
  }
  return order;
}

function orderCodes(maximum, primeIndex, notation, pairs, veblen) {
  if (maximum === 1) return Uint32Array.of(1);
  const primes = primeIndex.primesUpTo(maximum), count = primes.length;
  // The child codes of each principal are at most its prime's source index.
  const children = orderCodes(count, primeIndex, notation, pairs, veblen);
  if (!notation.unpackRawPrincipal) {
    return sequence(productLinks(maximum, children.map((i) => primes[i - 1])));
  }

  const childRank = ranks(children);
  let positionRank = childRank;
  if (veblen && pairs) {
    // Transfinitary matrix positions are sums of the child principals.
    const factors = children.map((i) => primes[i - 1]).filter((p) => p <= count);
    positionRank = ranks(sequence(productLinks(count, factors)));
  }
  const greatestChild = veblen ? new Uint32Array(maximum + 1) : undefined;
  const priority = new Float64Array(maximum + 1);
  for (let i = 1; i <= count; i += 1) {
    const [level, arg] = pairs
      ? [positionRank[pairs.levels[i]], pairs.args[i]]
      : notation.unpackRawPrincipal(i, primeIndex);
    const prime = primes[i - 1];
    priority[prime] = level * count + childRank[arg];
    if (veblen) greatestChild[prime] = childRank[arg];
  }
  primes.sort((a, b) => priority[a] - priority[b]);
  const links = productLinks(maximum, primes, undefined, greatestChild);
  return veblen ? mergeVeblenRows(links, greatestChild, children, childRank) : sequence(links);
}

// The Veblen position and argument codes use the same prime-index pairings
// as these three collapsing notations.
const columnEncoding = {binary: "buchholz_1", finitary: "buchholz", transfinitary: "ebocf"};

export function computeOrdinalRanks(name, entries, rowCount, checkpoints, primeIndex) {
  const column = columnEncoding[name], notation = entries[column ?? name].notation;
  const maximum = checkpoints ? checkpoints.at(-1) : rowCount;
  if (maximum > primeIndex.maximum) primeIndex = createSievedPrimeIndex(maximum);
  const pairs = notation.unpackRawPrincipals?.(primeIndex.primesUpTo(maximum).length, primeIndex);
  const order = orderCodes(maximum, primeIndex, notation, pairs, column !== undefined);
  if (!checkpoints) return order.map((code) => code - 1);

  const rank = new Uint32Array(maximum + 1);
  for (let i = 1; i < checkpoints.length; i += 1) rank[checkpoints[i]] = i;
  const rows = new Uint32Array(rowCount);
  let index = 0;
  for (const code of order) {
    if (rank[code]) rows[index++] = rank[code] - 1;
  }
  return rows;
}
