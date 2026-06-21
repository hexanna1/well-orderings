"""Pack the data needed to reconstruct the website's prime tables."""

from __future__ import annotations

import struct
from dataclasses import dataclass
from itertools import groupby

from encoder_registry import ENCODER_SPECS

BUNDLE_HEADER = struct.Struct("<4sII")
TABLE_HEADER = struct.Struct("<IIH")
HEIGHT_RUN = struct.Struct("<HB")
PRIME_BLOCK_SIZE = 32_768
RANK_REFERENCES = {"binary": "cantor", "finitary": "binary", "transfinitary": "cantor"}


@dataclass(frozen=True)
class OrdinalTable:
    ordinal_numbers: list[int]
    ordinal_heights: list[int]
    admissible_raw_codes: list[int] | None


def _pack_rank_deltas(numbers: list[int], reference_positions: dict[int, int]) -> bytes:
    output = bytearray()
    previous = -1
    for number in numbers:
        position = reference_positions[number]
        # Nearby rows often stay adjacent in both notations, even after moving.
        delta = position - previous - 1
        value = 2 * delta if delta >= 0 else -2 * delta - 1
        while value >= 128:
            output.append((value & 127) | 128)
            value >>= 7
        output.append(value)
        previous = position
    return bytes(output)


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
    primes = tables["cantor"].ordinal_numbers
    counts = [0] * (maximum // PRIME_BLOCK_SIZE + 1)
    for prime in primes:
        counts[prime // PRIME_BLOCK_SIZE] += 1
    reference_positions = {
        name: {number: position for position, number in enumerate(tables[name].ordinal_numbers)}
        for name in set(RANK_REFERENCES.values())
    }
    output = bytearray(BUNDLE_HEADER.pack(b"ORB1", maximum, len(primes)))
    output.extend(struct.pack(f"<{len(counts)}H", *counts))
    for name in ENCODER_SPECS:
        table = tables[name]
        reference = RANK_REFERENCES.get(name)
        deltas = _pack_rank_deltas(table.ordinal_numbers, reference_positions[reference]) if reference else b""
        heights = _pack_heights(table.ordinal_heights)
        maximum_code, bitmap = _pack_admissibility(table.admissible_raw_codes)
        output.extend(TABLE_HEADER.pack(len(deltas), maximum_code, len(heights) // HEIGHT_RUN.size))
        output.extend(deltas)
        output.extend(heights)
        output.extend(bitmap)
    return bytes(output)
