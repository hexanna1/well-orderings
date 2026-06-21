"""Prime indexing and factorization helpers."""

from __future__ import annotations

import gzip
import struct
from bisect import bisect_left, bisect_right
from collections.abc import Callable, Iterable, Iterator
from functools import cache, lru_cache
from itertools import accumulate, compress, islice
from math import gcd, isqrt, prod
from pathlib import Path
from threading import Lock
from typing import TypeVar


INDEX_DIRECTORY = Path(__file__).resolve().parent / "docs" / "data" / "indexes"
_RANK_CHUNK_SIZE = 256
_SMALL_PRIME_COUNT = 8
_TRIAL_GROUP_SIZE = 128
Value = TypeVar("Value")


def _require_int_at_least(value: int, minimum: int, name: str) -> None:
    if type(value) is not int or value < minimum:
        raise ValueError(f"{name} must be an integer >= {minimum}")


def _sieve_primes(limit: int) -> list[int]:
    odd_count = (limit + 1) // 2
    flags = bytearray(b"\x01") * odd_count
    for prime in range(3, isqrt(limit) + 1, 2):
        if flags[prime // 2]:
            start = prime * prime // 2
            count = (odd_count - 1 - start) // prime + 1
            flags[start::prime] = bytes(count)
    return [2] + [2 * i + 1 for i in range(1, odd_count) if flags[i]]


@lru_cache(maxsize=4)
def _sieving_primes(limit: int) -> list[int]:
    return _sieve_primes(limit)


class _PrimeBlocks:
    def __init__(self) -> None:
        data = gzip.decompress((INDEX_DIRECTORY / "prime_index.bin.gz").read_bytes())
        _, maximum, self.block_size = struct.unpack_from("<4sQI", data)
        counts = memoryview(data)[16:]
        split = len(counts) // 2
        # Keep complete blocks. The final partial block can be sieved through its
        # natural endpoint, including for queries just past the shipped maximum.
        complete = (maximum + 1) // self.block_size
        block_counts = (low + (high << 8) for low, high in zip(counts[:complete], counts[split:]))
        self.prefix = list(accumulate(block_counts, initial=0))
        self._tail_lock = Lock()

    @lru_cache(maxsize=256)
    def _block_flags(self, number: int) -> tuple[bytearray, tuple[int, ...]]:
        start = number * self.block_size
        stop = start + self.block_size
        first_odd = start | 1
        size = (stop - first_odd + 1) // 2
        flags = bytearray(b"\x01") * size
        limit = isqrt(stop - 1)
        base = first_odd // 2
        for prime in _sieving_primes(1 << limit.bit_length()):
            if prime == 2:
                continue
            if prime > limit:
                break
            # The odd multiples of p occupy slots p//2 modulo p in the
            # full odd sieve. Start at p² if it falls inside this block.
            square = prime * prime
            offset = square // 2 - base if square >= first_odd else (prime // 2 - base) % prime
            if offset >= size:
                continue
            if 2 * prime >= size:
                flags[offset] = 0
                if offset + prime < size:
                    flags[offset + prime] = 0
            else:
                flags[offset::prime] = bytes((size - 1 - offset) // prime + 1)
        if start == 0:
            flags[0] = 0
        # Both rank and selection only need to examine one short chunk.
        counts = tuple(accumulate((
            flags.count(1, start, start + _RANK_CHUNK_SIZE)
            for start in range(0, size, _RANK_CHUNK_SIZE)
        ), initial=0))
        return flags, counts

    @lru_cache(maxsize=1024)
    def _chunk_offsets(self, number: int, chunk: int) -> tuple[int, ...]:
        flags, _ = self._block_flags(number)
        start = chunk * _RANK_CHUNK_SIZE
        return tuple(compress(range(_RANK_CHUNK_SIZE), flags[start:start + _RANK_CHUNK_SIZE]))

    def _extend_prefix(self, *, block: int = 0, rank: int = 0) -> None:
        # The shipped checkpoints normally cover the query. Beyond them keep a
        # count per sieved block so successive queries can continue where we stopped.
        if block < len(self.prefix) and rank <= self.prefix[-1]:
            return
        with self._tail_lock:
            while block >= len(self.prefix) or rank > self.prefix[-1]:
                number = len(self.prefix) - 1
                _, counts = self._block_flags(number)
                count = counts[-1] + (number == 0)
                self.prefix.append(self.prefix[-1] + count)

    def rank(self, prime: int) -> int:
        if prime == 2:
            return 1
        if prime % 2 == 0:
            raise ValueError(f"{prime} is not prime")
        number = prime // self.block_size
        if number >= len(self.prefix):
            # Reject huge composites before allocating flags through the square
            # root of their block.
            for divisor in range(3, isqrt(prime) + 1, 2):
                if prime % divisor == 0:
                    raise ValueError(f"{prime} is not prime")
        flags, counts = self._block_flags(number)
        first_odd = (number * self.block_size) | 1
        offset = (prime - first_odd) // 2
        if not flags[offset]:
            raise ValueError(f"{prime} is not prime")
        self._extend_prefix(block=number)
        chunk = offset // _RANK_CHUNK_SIZE
        count = counts[chunk] + flags.count(1, chunk * _RANK_CHUNK_SIZE, offset + 1)
        return self.prefix[number] + count + (number == 0)

    def select(self, rank: int) -> int:
        if rank == 1:
            return 2
        self._extend_prefix(rank=rank)
        number = bisect_left(self.prefix, rank) - 1
        # The block prefix includes 2, but the chunk counts cover only odds.
        local_rank = rank - self.prefix[number] - (number == 0)
        _, counts = self._block_flags(number)
        chunk = bisect_left(counts, local_rank) - 1
        index = local_rank - counts[chunk] - 1
        offset = chunk * _RANK_CHUNK_SIZE + self._chunk_offsets(number, chunk)[index]
        return ((number * self.block_size) | 1) + 2 * offset


@cache
def _prime_blocks() -> _PrimeBlocks:
    return _PrimeBlocks()


class _DenseSieve:
    def __init__(self, limit: int) -> None:
        self.limit = limit
        self.primes = _sieve_primes(limit)
        self.ranks = {prime: rank for rank, prime in enumerate(self.primes, 1)}
        self._products: dict[int, int] = {}

    def group_product(self, start: int) -> int:
        product = self._products.get(start)
        if product is None:
            product = prod(self.primes[start:start + _TRIAL_GROUP_SIZE])
            self._products[start] = product
        return product


class PrimeIndexHelper:
    def __init__(self) -> None:
        self._sieve = _DenseSieve(2)
        self._sieve_lock = Lock()

    def cached_by_prime(self, from_index: Callable[[int], Value]) -> Callable[[int], Value]:
        """Reuse a prime's contribution across products and multiplicities."""
        @lru_cache(maxsize=8192)
        def lookup(prime: int) -> Value:
            return from_index(self.prime_index(prime))

        return lookup

    def _extend_through(self, limit: int) -> _DenseSieve:
        sieve = self._sieve
        if limit <= sieve.limit:
            return sieve
        with self._sieve_lock:
            if limit > self._sieve.limit:
                self._sieve = _DenseSieve(max(limit, 2 * self._sieve.limit))
            return self._sieve

    def prime_at_index(self, index: int) -> int:
        _require_int_at_least(index, 1, "index")
        # Small isolated queries avoid loading the block directory. Prepared
        # table lookups use the dense prefix already held by this helper.
        sieve = self._sieve
        if index <= len(sieve.primes):
            return sieve.primes[index - 1]
        if index > 512:
            return _prime_blocks().select(index)
        while len(sieve.primes) < index:
            sieve = self._extend_through(max(16, 2 * sieve.limit))
        return sieve.primes[index - 1]

    def prime_index(self, prime: int) -> int:
        _require_int_at_least(prime, 2, "prime")
        sieve = self._sieve
        if prime > sieve.limit:
            if prime > 4096:
                return _prime_blocks().rank(prime)
            sieve = self._extend_through(prime)
        index = sieve.ranks.get(prime)
        if index is None:
            raise ValueError(f"{prime} is not prime")
        return index

    def primes_up_to(self, n: int) -> list[int]:
        _require_int_at_least(n, 0, "n")
        if n < 2:
            return []

        primes = self._extend_through(n).primes
        return primes[:bisect_right(primes, n)]

    def factorize(self, n: int) -> list[tuple[int, int]]:
        _require_int_at_least(n, 1, "n")
        if n == 1:
            return []

        sieve = self._sieve
        if n in sieve.ranks:
            return [(n, 1)]

        factors: list[tuple[int, int]] = []
        remainder = n
        primes: Iterable[int] = sieve.primes
        # Grouping pays for longer searches when the sieve is already large
        # enough. Otherwise let small factors reduce the required sieve first.
        if 100_000 <= n <= sieve.limit * sieve.limit:
            def grouped_primes() -> Iterator[int]:
                # On each resumption the trial loop has removed all powers
                # of the previous divisor, shortening the remaining search.
                yield from sieve.primes[:_SMALL_PRIME_COUNT]
                for start in range(_SMALL_PRIME_COUNT, len(sieve.primes), _TRIAL_GROUP_SIZE):
                    if sieve.primes[start] ** 2 > remainder:
                        break
                    common = gcd(remainder, sieve.group_product(start))
                    if common == 1:
                        continue
                    if common in sieve.ranks:
                        yield common
                    else:
                        yield from sieve.primes[start:start + _TRIAL_GROUP_SIZE]

            primes = grouped_primes()

        while remainder > 1:
            for prime in primes:
                if prime * prime > remainder:
                    break
                if remainder % prime == 0:
                    exp = 0
                    while remainder % prime == 0:
                        remainder //= prime
                        exp += 1
                    factors.append((prime, exp))
                    if remainder in sieve.ranks:
                        break
            else:
                limit = isqrt(remainder)
                if limit > sieve.limit:
                    cursor = len(sieve.primes)
                    sieve = self._extend_through(min(limit, max(16, 2 * sieve.limit)))
                    primes = islice(sieve.primes, cursor, None)
                    continue
            break

        if remainder > 1:
            factors.append((remainder, 1))
        return factors
