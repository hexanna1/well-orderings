"""Guarded arguments and rank indexes for collapsing ordinals."""

from __future__ import annotations

import gzip
import struct
from array import array
from bisect import bisect_left
from collections.abc import Callable, Iterable, Iterator, Sequence
from functools import cache, lru_cache
from itertools import accumulate
from pathlib import Path
from threading import Lock
from typing import Any, Generic, TypeVar

from prime_index import INDEX_DIRECTORY, PrimeIndexHelper, _require_int_at_least


Ordinal = TypeVar("Ordinal")
Principal = TypeVar("Principal")
TERM_CACHE_SIZE = 8192
ARTIFACTS = Path(__file__).resolve().parent / "_admissibility"
RAW_CHUNK_SIZE = 100_000
BASE_STRIDE = 50


def guarded_arguments(level, ordinal: Ordinal, *, compare_ordinal_levels=None, legal: bool) -> Iterator[Ordinal]:
    """Visit the hereditary support. For a legal term, only its upper bounds are needed."""
    pending = [ordinal]
    seen: set[int] = set()
    while pending:
        node = pending.pop()
        if id(node) in seen:
            continue
        seen.add(id(node))
        for principal, _ in node.terms:
            if compare_ordinal_levels is None:
                order = principal.level - level
            else:
                order = compare_ordinal_levels(principal.level, level)
            if order < 0:
                continue
            yield principal.arg
            if compare_ordinal_levels is not None:
                pending.append(principal.level)
            # At equal levels, legality puts the nested guards below principal.arg.
            if not legal or order > 0:
                pending.append(principal.arg)


@cache
def _checkpoints(name: str) -> tuple[array, array]:
    path = INDEX_DIRECTORY / f"{name}_admissible.bin.gz"
    data = memoryview(gzip.decompress(path.read_bytes()))
    _, _, segment_count, _ = struct.unpack_from("<4sIII", data)
    ranks = array("I")
    codes = array("I")
    offset = 16
    for _ in range(segment_count):
        first_rank, stride, count, base, code = struct.unpack_from("<5I", data, offset)
        offset += 20
        ranks.extend(range(first_rank, first_rank + count * stride, stride))
        codes.append(code)
        for _ in range(count - 1):
            residual = data[offset]
            offset += 1
            if residual == 255:
                (code,) = struct.unpack_from("<I", data, offset)
                offset += 4
            else:
                code += base + residual
            codes.append(code)
    return ranks, codes


@lru_cache(maxsize=64)
def _local_checkpoints(path: Path) -> tuple[range, array] | None:
    """Use the generator's finer checkpoints when this chunk is available."""
    try:
        data = path.read_bytes()
    except FileNotFoundError:
        return None
    start, _, before, _, count, bits = struct.unpack_from("<5IB", data, 4)
    first = (before // BASE_STRIDE + 1) * BASE_STRIDE
    ranks = range(first, first + count * BASE_STRIDE, BASE_STRIDE)
    # The first gap is relative to the raw start of this chunk.
    gaps: Iterable[int]
    if bits == 8:
        gaps = data[28:]
    else:
        word = int.from_bytes(data[28:], "little")
        mask = (1 << bits) - 1
        gaps = ((word >> (i * bits)) & mask for i in range(count))
    codes = array("I", accumulate(gaps, initial=start))
    return ranks, codes[1:]


def _nearest(points: tuple[Sequence[int], Sequence[int]], field: int, target: int) -> tuple[int, int]:
    values = points[field]
    i = bisect_left(values, target)
    if i and (i == len(values) or target - values[i - 1] <= values[i] - target):
        i -= 1
    return points[0][i], points[1][i]


class RawCodes(Generic[Ordinal, Principal]):
    """Bound the decode cache and keep the inverse on the immutable ordinal.

    A term has one raw code across all levels of its own notation.
    The two Buchholz notations can share a term but number it differently.
    """

    def __init__(
        self,
        primes: PrimeIndexHelper,
        ordinal_type: type[Ordinal],
        unpack: Callable[[int], Principal],
        pack: Callable[[Principal], int],
    ) -> None:
        self.primes = primes
        self.ordinal_type = ordinal_type
        self.pack = pack
        principal = primes.cached_by_prime(unpack)

        @lru_cache(maxsize=TERM_CACHE_SIZE)
        def candidate(n: int) -> Ordinal:
            terms = [(principal(p), exp) for p, exp in primes.factorize(n)]
            ordinal = ordinal_type._from_distinct_terms(terms)
            object.__setattr__(ordinal, "_raw_code", n)
            return ordinal

        self.candidate = candidate

    def decode(self, n: int) -> Ordinal:
        _require_int_at_least(n, 1, "n")
        return self.candidate(n)

    def cached_code(self, ordinal: Ordinal) -> int | None:
        return ordinal._raw_code if type(ordinal) is self.ordinal_type else None

    def encode(self, ordinal: Ordinal) -> int:
        n = self.cached_code(ordinal)
        if n is None:
            n = 1
            for principal, coeff in ordinal.terms:
                n *= self.primes.prime_at_index(self.pack(principal)) ** coeff
            if type(ordinal) is self.ordinal_type:
                object.__setattr__(ordinal, "_raw_code", n)
        return n


class AdmissibleIndex(Generic[Ordinal]):
    def __init__(
        self,
        raw: RawCodes[Ordinal, Any],
        admissible: Callable[[Ordinal], bool],
        checkpoint_name: str | None = None,
    ) -> None:
        self.raw = raw
        self.admissible = admissible
        self.checkpoint_name = checkpoint_name
        # Position zero is the boundary before the first admissible raw code.
        self.prefix = [0]
        self._half_rank = 1
        self._prefix_lock = Lock()
        self.cursor = (0, 0)

    def _append(self) -> None:
        code = self.prefix[-1] + 1
        while True:
            # At level zero doubling adds only a finite tail with guard 0.
            # A guard from an odd prime p has code < p, so its nonfinite
            # part differs from the candidate's (whose odd code includes p).
            # Thus the even hits are exactly the prefix hits doubled.
            if self.checkpoint_name is not None and code % 2 == 0:
                # The prefix already includes 1 and every doubled hit so far.
                if self.prefix[self._half_rank] == code // 2:
                    self._half_rank += 1
                    break
            elif self.admissible(self.raw.candidate(code)):
                break
            code += 1
        self.prefix.append(code)

    def prepare(self, count: int) -> None:
        if count >= len(self.prefix):
            with self._prefix_lock:
                while len(self.prefix) <= count:
                    self._append()

    def table_codes(self, count: int) -> list[int]:
        self.prepare(count)
        return self.prefix[1:count + 1]

    def _anchor(self, name: str, target: int, *, by_rank: bool) -> tuple[int, int]:
        field = 0 if by_rank else 1
        prefix_rank = len(self.prefix) - 1
        best = min(
            _nearest(_checkpoints(name), field, target),
            self.cursor,
            (prefix_rank, self.prefix[prefix_rank]),
            key=lambda point: abs(point[field] - target),
        )
        distance = abs(best[field] - target)
        if distance <= 1:
            return best
        # A coarse anchor locates the relevant raw chunk even for rank queries.
        # At a chunk boundary either source may give the closer starting point.
        code = best[1] if by_rank else target
        chunk = max(0, code - 1) // RAW_CHUNK_SIZE
        local = _local_checkpoints(ARTIFACTS / f"{name}.{chunk:05d}.bin")
        if local is not None:
            point = _nearest(local, field, target)
            if abs(point[field] - target) < distance:
                return point
        return best

    def unrank(self, rank: int) -> Ordinal:
        _require_int_at_least(rank, 1, "rank")
        if self.checkpoint_name is None or rank < len(self.prefix) + 64:
            self.prepare(rank)
            return self.raw.decode(self.prefix[rank])
        current, code = self._anchor(self.checkpoint_name, rank, by_rank=True)
        step = 1 if rank > current else -1
        while current != rank:
            code += step
            if self.admissible(self.raw.candidate(code)):
                current += step
        self.cursor = (rank, code)
        return self.raw.decode(code)

    def rank(self, ordinal: Ordinal) -> int:
        # A known raw code is not necessarily admissible at this level. A
        # match in this particular index is already a proof that it is.
        code = self.raw.cached_code(ordinal)
        if code is not None:
            last_rank, last_code = self.cursor
            if code == last_code:
                return last_rank
            if code <= self.prefix[-1]:
                with self._prefix_lock:
                    rank = bisect_left(self.prefix, code)
                    if self.prefix[rank] == code:
                        return rank
        if not self.admissible(ordinal):
            raise ValueError("argument is not admissible at this level")
        if code is None:
            code = self.raw.encode(ordinal)
        if self.checkpoint_name is None or code <= self.prefix[-1] + 64:
            with self._prefix_lock:
                while self.prefix[-1] < code:
                    self._append()
                return bisect_left(self.prefix, code)
        rank, current = self._anchor(self.checkpoint_name, code, by_rank=False)
        step = 1 if code > current else -1
        while current != code:
            current += step
            if current == code or self.admissible(self.raw.candidate(current)):
                rank += step
        self.cursor = (rank, code)
        return rank
