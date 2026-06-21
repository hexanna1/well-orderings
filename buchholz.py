"""Buchholz ordinal term model and prime-index encoder."""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass, field
from functools import cached_property, cmp_to_key, lru_cache, partial

from admissible_index import TERM_CACHE_SIZE, AdmissibleIndex, RawCodes, guarded_arguments
from prime_index import PrimeIndexHelper, _require_int_at_least
from rendered_ordinal import RenderedOrdinal, with_coefficient_latex


@dataclass(frozen=True)
class Principal:
    # Buchholz principal term psi_level(arg), with any finite level.
    level: int
    arg: Ordinal
    _cached_hash: int | None = field(default=None, init=False, repr=False, compare=False)

    def __post_init__(self) -> None:
        _require_int_at_least(self.level, 0, "level")

    def __hash__(self) -> int:
        value = self._cached_hash
        if value is None:
            value = hash((self.level, self.arg))
            object.__setattr__(self, "_cached_hash", value)
        return value

    @cached_property
    def _same_base_omega_latex(self) -> str | None:
        decomposed = _decompose_same_base_multiple(self.arg, self.level)
        if decomposed is None:
            return None

        quotient, tail = decomposed
        return RenderedOrdinal.monomial(
            _omega_level_latex(self.level), quotient.one_plus(), _omega_power_rendered(tail)
        ).latex


Term = tuple[Principal, int]


@dataclass(frozen=True)
class Ordinal:
    # Structurally canonical finite descending sum of Buchholz principal terms.
    #
    # This class deliberately represents both legal and raw terms. Use
    # `Ordinal.from_legal_terms` when Buchholz normal-form legality is required.
    terms: tuple[Term, ...]
    _cached_hash: int | None = field(default=None, init=False, repr=False, compare=False)
    _raw_code: int | None = field(default=None, init=False, repr=False, compare=False)

    def __post_init__(self) -> None:
        normalized = _normalize_terms(self.terms)
        if normalized != self.terms:
            raise ValueError("terms must be structurally canonical; use Ordinal.raw_from_terms")

    @classmethod
    def _unchecked(cls, terms: tuple[Term, ...]) -> Ordinal:
        obj = object.__new__(cls)
        object.__setattr__(obj, "terms", terms)
        object.__setattr__(obj, "_cached_hash", None)
        return obj

    def __hash__(self) -> int:
        value = self._cached_hash
        if value is None:
            value = hash((self.terms,))
            object.__setattr__(self, "_cached_hash", value)
        return value

    @classmethod
    def zero(cls) -> Ordinal:
        return cls._unchecked(())

    @classmethod
    def raw_from_terms(cls, terms: Iterable[Term]) -> Ordinal:
        return cls._unchecked(_normalize_terms(tuple(terms)))

    @classmethod
    def from_legal_terms(cls, terms: Iterable[Term]) -> Ordinal:
        ordinal = cls.raw_from_terms(terms)
        if not is_legal(ordinal):
            raise ValueError("ordinal is not in Buchholz normal form")
        return ordinal

    @classmethod
    def _from_distinct_terms(cls, terms: list[Term]) -> Ordinal:
        # Prime factors produce distinct principals.
        if len(terms) > 1:
            terms.sort(key=cmp_to_key(lambda a, b: _cmp_principal(a[0], b[0])), reverse=True)
        return cls._unchecked(tuple(terms))

    def is_zero(self) -> bool:
        return not self.terms

    def is_one(self) -> bool:
        return self == ONE

    def to_latex(self) -> str:
        if self.is_zero():
            return "0"

        parts: list[str] = []
        for principal, coeff in self.terms:
            parts.append(_term_to_latex(principal, coeff))
        return "+".join(parts)


ZERO = Ordinal.zero()
PSI0_ZERO = Principal(0, ZERO)
PSI1_ZERO = Principal(1, ZERO)
ONE = Ordinal._unchecked(((PSI0_ZERO, 1),))
OMEGA = Ordinal._unchecked(((PSI1_ZERO, 1),))


def _normalize_terms(terms: tuple[Term, ...]) -> tuple[Term, ...]:
    counts: dict[Principal, int] = {}
    for principal, coeff in terms:
        _require_int_at_least(coeff, 0, "coeff")
        if coeff == 0:
            continue
        _require_int_at_least(principal.level, 0, "level")
        counts[principal] = counts.get(principal, 0) + coeff

    principals = [principal for principal, coeff in counts.items() if coeff]
    principals.sort(key=cmp_to_key(_cmp_principal), reverse=True)
    return tuple((principal, counts[principal]) for principal in principals)


def _is_principal_one(principal: Principal) -> bool:
    return principal.level == 0 and principal.arg.is_zero()


def _term_to_latex(principal: Principal, coeff: int) -> str:
    if _is_principal_one(principal):
        return str(coeff)
    return with_coefficient_latex(_principal_to_latex(principal), coeff)


@lru_cache(maxsize=TERM_CACHE_SIZE)
def _is_below_epsilon0(ordinal: Ordinal) -> bool:
    return all(principal.level == 0 and _is_below_epsilon0(principal.arg) for principal, _ in ordinal.terms)


def _starts_above_level(ordinal: Ordinal, level: int) -> bool:
    return bool(ordinal.terms) and ordinal.terms[0][0].level > level


def _is_epsilon_number(ordinal: Ordinal) -> bool:
    if len(ordinal.terms) != 1:
        return False
    principal, coeff = ordinal.terms[0]
    return coeff == 1 and _starts_above_level(principal.arg, principal.level)


def _raw_omega_power_latex(exponent: Ordinal) -> str:
    if exponent.is_zero():
        return "1"
    if exponent.is_one():
        return "\\omega"
    return f"\\omega^{{{exponent.to_latex()}}}"


def _decompose_same_base_multiple(ordinal: Ordinal, base_level: int) -> tuple[RenderedOrdinal, Ordinal] | None:
    quotient_parts: list[RenderedOrdinal] = []
    tail_terms: list[Term] = []

    for principal, coeff in ordinal.terms:
        if principal.level > base_level:
            return None
        if principal.level == base_level:
            quotient = _omega_power_for_same_base(principal.arg, base_level)
            if quotient is None:
                return None
            quotient_parts.append(quotient.with_coefficient(coeff))
        else:
            tail_terms.append((principal, coeff))

    return RenderedOrdinal.sum(quotient_parts), Ordinal._unchecked(tuple(tail_terms))


def _omega_power_rendered(exponent: Ordinal) -> RenderedOrdinal:
    if exponent.is_zero():
        return RenderedOrdinal.finite(1)
    if _is_epsilon_number(exponent):
        return RenderedOrdinal(exponent.to_latex())

    leading_level = exponent.terms[0][0].level
    if leading_level == 0:
        return RenderedOrdinal(_raw_omega_power_latex(exponent))

    rendered = _omega_power_for_same_base(exponent, leading_level)
    if rendered is not None:
        return rendered
    return RenderedOrdinal(_raw_omega_power_latex(exponent))


def _omega_power_for_same_base(exponent: Ordinal, base_level: int) -> RenderedOrdinal | None:
    decomposed = _decompose_same_base_multiple(exponent, base_level)
    if decomposed is None:
        return None

    quotient, tail = decomposed
    return RenderedOrdinal.monomial(_omega_level_latex(base_level), quotient, _omega_power_rendered(tail))


def _level_to_latex(level: int) -> str:
    if level < 0:
        raise ValueError("level must be >= 0")
    return str(level)


def _omega_level_latex(level: int) -> str:
    if level < 1:
        raise ValueError("level must be >= 1")
    if level == 1:
        return "\\Omega"
    return f"\\Omega_{{{level}}}"


def _principal_to_latex(principal: Principal) -> str:
    if principal.level == 0:
        if _is_below_epsilon0(principal.arg):
            return _raw_omega_power_latex(principal.arg)

        rendered_arg = principal.arg.to_latex()
        return f"\\psi_{{0}}({rendered_arg})"

    rendered = principal._same_base_omega_latex
    if rendered is not None:
        return rendered

    return _principal_raw_latex(principal)


def _principal_raw_latex(principal: Principal) -> str:
    if principal.arg.is_zero():
        return _omega_level_latex(principal.level)
    return f"\\psi_{{{_level_to_latex(principal.level)}}}({principal.arg.to_latex()})"


def _cmp_principal(a: Principal, b: Principal) -> int:
    if a is b:
        return 0
    if a.level != b.level:
        return -1 if a.level < b.level else 1
    return _cmp_ordinal(a.arg, b.arg)


def _cmp_ordinal(a: Ordinal, b: Ordinal) -> int:
    if a is b:
        return 0
    for (a_principal, a_coeff), (b_principal, b_coeff) in zip(a.terms, b.terms):
        head_cmp = _cmp_principal(a_principal, b_principal)
        if head_cmp != 0:
            return head_cmp
        if a_coeff != b_coeff:
            return -1 if a_coeff < b_coeff else 1
    return (len(a.terms) > len(b.terms)) - (len(a.terms) < len(b.terms))


@lru_cache(maxsize=TERM_CACHE_SIZE, typed=True)
def is_admissible(level: int, arg: Ordinal) -> bool:
    _require_int_at_least(level, 0, "level")
    if not is_legal(arg):
        return False
    return all(_cmp_ordinal(guard, arg) < 0 for guard in guarded_arguments(level, arg, legal=True))


@lru_cache(maxsize=TERM_CACHE_SIZE)
def is_legal(ordinal: Ordinal) -> bool:
    return all(is_admissible(principal.level, principal.arg) for principal, _ in ordinal.terms)


class BuchholzOrdinalEncoder:
    def __init__(self) -> None:
        self.prime_helper = PrimeIndexHelper()
        self._raw = RawCodes(self.prime_helper, Ordinal, self._raw_principal, self._raw_index)
        self._admissible_indexes: dict[int, AdmissibleIndex[Ordinal]] = {}

    def factorize(self, n: int) -> list[tuple[int, int]]:
        return self.prime_helper.factorize(n)

    def prime_index(self, p: int) -> int:
        return self.prime_helper.prime_index(p)

    def prime_at_index(self, index: int) -> int:
        return self.prime_helper.prime_at_index(index)

    def _admissible_index(self, level: int) -> AdmissibleIndex[Ordinal]:
        _require_int_at_least(level, 0, "level")
        index = self._admissible_indexes.get(level)
        if index is None:
            index = AdmissibleIndex(
                self._raw, partial(is_admissible, level),
                "buchholz" if level == 0 else None,
            )
            self._admissible_indexes[level] = index
        return index

    def _unpack_source_index(self, source_index: int) -> tuple[int, int]:
        _require_int_at_least(source_index, 1, "source_index")

        level = 0
        odd_part = source_index
        while odd_part % 2 == 0:
            odd_part //= 2
            level += 1
        return level, (odd_part + 1) // 2

    def _pack_source_index(self, level: int, child_code: int) -> int:
        _require_int_at_least(level, 0, "level")
        _require_int_at_least(child_code, 1, "child_code")
        return (2**level) * (2 * child_code - 1)

    def _raw_principal(self, source_index: int) -> Principal:
        level, child_code = self._unpack_source_index(source_index)
        return Principal(level, self._raw.candidate(child_code))

    def _raw_index(self, principal: Principal) -> int:
        return self._pack_source_index(principal.level, self.raw_code(principal.arg))

    def raw_decode(self, n: int) -> Ordinal:
        return self._raw.decode(n)

    def raw_code(self, ordinal: Ordinal) -> int:
        return self._raw.encode(ordinal)

    def admissible_rank(self, level: int, arg: Ordinal) -> int:
        return self._admissible_index(level).rank(arg)

    def admissible_unrank(self, level: int, rank: int) -> Ordinal:
        return self._admissible_index(level).unrank(rank)

    def argument_code(self, ordinal: Ordinal) -> int:
        if not is_legal(ordinal):
            raise ValueError("ordinal is not in Buchholz normal form")

        n = 1
        for principal, coeff in ordinal.terms:
            rank = self.admissible_rank(principal.level, principal.arg)
            source_index = self._pack_source_index(principal.level, rank)
            n *= self.prime_at_index(source_index) ** coeff
        return n

    def argument_decode(self, n: int) -> Ordinal:
        _require_int_at_least(n, 1, "n")

        terms: list[Term] = []
        for prime, exp in self.factorize(n):
            source_index = self.prime_index(prime)
            level, rank = self._unpack_source_index(source_index)
            terms.append((Principal(level, self.admissible_unrank(level, rank)), exp))
        return Ordinal._from_distinct_terms(terms)

    def is_buchholz_ordinal(self, ordinal: Ordinal) -> bool:
        return is_legal(ordinal) and all(principal.level == 0 for principal, _ in ordinal.terms)

    def ordinal(self, n: int) -> Ordinal:
        _require_int_at_least(n, 1, "n")

        terms: list[Term] = []
        for prime, exp in self.factorize(n):
            rank = self.prime_index(prime)
            terms.append((Principal(0, self.admissible_unrank(0, rank)), exp))
        return Ordinal._from_distinct_terms(terms)

    def natural(self, ordinal: Ordinal) -> int:
        n = 1
        for principal, coeff in ordinal.terms:
            if principal.level != 0:
                raise ValueError("ordinal is not a Buchholz ordinal below psi_0(Omega_omega)")
            rank = self.admissible_rank(0, principal.arg)
            n *= self.prime_at_index(rank) ** coeff
        return n

    def prepare_prime_table(self, limit: int) -> None:
        count = len(self.prime_helper.primes_up_to(limit))
        self._admissible_index(0).prepare(count)

    def prime_table_admissible_raw_codes(self, count: int) -> list[int]:
        return self._admissible_index(0).table_codes(count)
