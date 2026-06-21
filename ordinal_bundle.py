"""Pack the data needed to reconstruct the website's prime tables."""

from __future__ import annotations

import struct
from dataclasses import dataclass
from itertools import groupby

from encoder_registry import ENCODER_SPECS
from prime_index import PrimeIndexHelper

BUNDLE_HEADER = struct.Struct("<4sII")
TABLE_HEADER = struct.Struct("<IH")
HEIGHT_RUN = struct.Struct("<HB")
PRIME_BLOCK_SIZE = 32_768


@dataclass(frozen=True)
class OrdinalTable:
    ordinal_heights: list[int]
    admissible_raw_codes: list[int] | None


def table_primes(maximum: int) -> list[int]:
    """The two columns need equal numbers of entries, including on the last page."""
    primes = PrimeIndexHelper().primes_up_to(maximum)
    if len(primes) < 2:
        raise ValueError("The two-column tables need at least two primes. Use a cutoff of 3 or higher.")
    if len(primes) % 2:
        raise ValueError(
            f"A cutoff of {maximum} gives {len(primes)} rows. The two-column tables need an even "
            f"number of rows. Use {primes[-1] - 1} for {len(primes) - 1} rows."
        )
    return primes


def _pack_heights(heights: list[int]) -> bytes:
    output = bytearray()
    for height, group in groupby(heights):
        count = sum(1 for _ in group)
        while count > 0xFFFF:
            output.extend(HEIGHT_RUN.pack(0xFFFF, height))
            count -= 0xFFFF
        output.extend(HEIGHT_RUN.pack(count, height))
    return bytes(output)


def _pack_admissibility(codes: list[int] | None) -> tuple[int, bytes]:
    if codes is None:
        return 0, b""
    maximum = codes[-1]
    bitmap = bytearray((maximum + 15) // 16)
    # Powers of two contribute finite tails. At level zero they neither add
    # nonzero guards nor change the comparison with any existing guard:
    # each guard has a raw code smaller than its containing prime factor.
    for code in codes:
        if code % 2:
            index = code // 2
            bitmap[index // 8] |= 1 << (index % 8)
    return maximum, bytes(bitmap)


def encode_bundle(tables: dict[str, OrdinalTable], maximum: int) -> bytes:
    """Encode sections in the website's encoder order."""
    primes = table_primes(maximum)
    counts = [0] * (maximum // PRIME_BLOCK_SIZE + 1)
    for prime in primes:
        counts[prime // PRIME_BLOCK_SIZE] += 1
    output = bytearray(BUNDLE_HEADER.pack(b"ORB1", maximum, len(primes)))
    output.extend(struct.pack(f"<{len(counts)}H", *counts))
    for name in ENCODER_SPECS:
        table = tables[name]
        heights = _pack_heights(table.ordinal_heights)
        maximum_code, bitmap = _pack_admissibility(table.admissible_raw_codes)
        output.extend(TABLE_HEADER.pack(maximum_code, len(heights) // HEIGHT_RUN.size))
        output.extend(heights)
        output.extend(bitmap)
    return bytes(output)
