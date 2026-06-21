"""
Hereditary prime-index encoder for the standard finitary Veblen normal form
below the small Veblen ordinal.

The normal-form theorem says that every nonzero ordinal below that limit has a
unique finite sum of descending finitary Veblen terms. The comparison and side
condition below follow the standard finite-string presentation, not the
set-coded finite-support presentation. See the "Finitely many variables" section
of:
https://en.wikipedia.org/wiki/Veblen_function

The encoder is bijective because unique prime factorization gives a finite
multiset of node indices, the 2-adic prime-index split bijects each node index
with finite raw argument codes, and the active-argument tail repair bijects raw
arguments onto the canonical arguments allowed by the normal form theorem.
"""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass
from functools import cached_property, cmp_to_key

from prime_index import PrimeIndexHelper


def _require_int_at_least(value: int, minimum: int, name: str) -> None:
    if type(value) is not int or value < minimum:
        raise ValueError(f"{name} must be an integer >= {minimum}")


@dataclass(frozen=True)
class Veblen:
    # Finite Veblen argument vector. args[0] is the active/rightmost argument.
    args: tuple[Ordinal, ...]

    def __post_init__(self) -> None:
        if not self.args:
            raise ValueError("veblen term must have at least one argument")
        length = len(self.args)
        while length > 1 and self.args[length - 1].is_zero():
            length -= 1
        if length != len(self.args):
            object.__setattr__(self, "args", self.args[:length])

    @cached_property
    def is_preferred(self) -> bool:
        return all(_cmp_ordinal_to_principal(arg, self) < 0 for arg in self.args)


Term = tuple[Veblen, int]


@dataclass(frozen=True)
class Ordinal:
    # Finitary Veblen normal form: strictly decreasing principal terms with coefficients.
    terms: tuple[Term, ...]

    def __post_init__(self) -> None:
        normalized = type(self)._from_normal_form_terms(self.terms)
        if normalized.terms != self.terms:
            raise ValueError("terms must be canonical finitary Veblen normal form; use Ordinal.from_terms")

    @classmethod
    def _unchecked(cls, terms: tuple[Term, ...]) -> Ordinal:
        obj = object.__new__(cls)
        object.__setattr__(obj, "terms", terms)
        return obj

    @classmethod
    def zero(cls) -> Ordinal:
        return cls._unchecked(())

    def is_zero(self) -> bool:
        return not self.terms

    def is_one(self) -> bool:
        return self == ONE

    @classmethod
    def from_terms(cls, terms: Iterable[Term]) -> Ordinal:
        return cls._from_normal_form_terms(terms)

    @classmethod
    def _from_normal_form_terms(cls, terms: Iterable[Term]) -> Ordinal:
        counts: dict[Veblen, int] = {}
        for veblen, coeff in terms:
            _require_int_at_least(coeff, 1, "coeff")
            if not veblen.is_preferred:
                raise ValueError("ordinal is not in preferred finitary Veblen normal form")
            counts[veblen] = counts.get(veblen, 0) + coeff
        return cls._from_counts(counts)

    @classmethod
    def _from_counts(cls, counts: dict[Veblen, int]) -> Ordinal:
        veblens = [veblen for veblen, coeff in counts.items() if coeff]
        if not veblens:
            return cls.zero()
        veblens.sort(key=cmp_to_key(_cmp_veblen), reverse=True)
        return cls._unchecked(tuple((veblen, counts[veblen]) for veblen in veblens))

    def to_latex(self) -> str:
        # Keep cache access in this method so rendering nested terms adds no extra frames.
        cached = self.__dict__.get("_latex")
        if cached is not None:
            return cached
        if self.is_zero():
            return "0"

        parts: list[str] = []
        for veblen, coeff in self.terms:
            if _is_veblen_one(veblen):
                parts.append(str(coeff))
                continue

            rendered = _veblen_to_latex(veblen)
            if coeff > 1:
                rendered = f"{rendered}{coeff}"
            parts.append(rendered)
        latex = "+".join(parts)
        self.__dict__["_latex"] = latex
        return latex


ZERO = Ordinal.zero()
VEBLEN_ONE = Veblen((ZERO,))
ONE = Ordinal._unchecked(((VEBLEN_ONE, 1),))


def _is_veblen_one(veblen: Veblen) -> bool:
    return len(veblen.args) == 1 and veblen.args[0].is_zero()


def _as_finite_nat(ordinal: Ordinal) -> int | None:
    if ordinal.is_zero():
        return 0
    if len(ordinal.terms) != 1:
        return None
    veblen, coeff = ordinal.terms[0]
    if not _is_veblen_one(veblen):
        return None
    return coeff


def _veblen_to_latex(veblen: Veblen) -> str:
    if len(veblen.args) == 3:
        gamma, beta, alpha = veblen.args
        if alpha.is_one() and beta.is_zero():
            return f"\\Gamma_{{{gamma.to_latex()}}}"

    if len(veblen.args) == 1:
        gamma = veblen.args[0]
        if gamma.is_zero():
            return "1"
        if gamma.is_one():
            return "\\omega"
        return f"\\omega^{{{gamma.to_latex()}}}"

    if len(veblen.args) == 2:
        gamma, beta = veblen.args
        beta_nat = _as_finite_nat(beta)
        if beta_nat == 0:
            return _veblen_to_latex(Veblen((gamma,)))
        if beta_nat == 1:
            return f"\\varepsilon_{{{gamma.to_latex()}}}"
        if beta_nat == 2:
            return f"\\zeta_{{{gamma.to_latex()}}}"
        return f"\\varphi_{{{beta.to_latex()}}}({gamma.to_latex()})"

    rendered_args = ",".join(arg.to_latex() for arg in reversed(veblen.args))
    return f"\\varphi({rendered_args})"


def _cmp_ordinal(a: Ordinal, b: Ordinal) -> int:
    if a is b:
        return 0
    for (a_veblen, a_coeff), (b_veblen, b_coeff) in zip(a.terms, b.terms):
        head_cmp = _cmp_veblen(a_veblen, b_veblen)
        if head_cmp != 0:
            return head_cmp
        if a_coeff != b_coeff:
            return -1 if a_coeff < b_coeff else 1
    return (len(a.terms) > len(b.terms)) - (len(a.terms) < len(b.terms))


def _cmp_ordinal_to_principal(ordinal: Ordinal, principal: Veblen) -> int:
    if not ordinal.terms:
        return -1
    head, coefficient = ordinal.terms[0]
    order = _cmp_veblen(head, principal)
    if order:
        return order
    return int(coefficient > 1 or len(ordinal.terms) > 1)


def _cmp_lesser_remainder(
    lesser_args: tuple[Ordinal, ...],
    stop: int,
    greater: Veblen,
) -> int:
    for index in range(stop - 1, -1, -1):
        arg_cmp = _cmp_ordinal_to_principal(lesser_args[index], greater)
        if arg_cmp < 0:
            continue
        if arg_cmp > 0:
            return 1

        for lower_index in range(index - 1, -1, -1):
            if not lesser_args[lower_index].is_zero():
                return 1
        return 0
    return -1


def _cmp_veblen(a: Veblen, b: Veblen) -> int:
    if a is b:
        return 0
    a_length, b_length = len(a.args), len(b.args)
    # The longer vector has a nonzero argument beyond the shorter vector.
    if a_length < b_length:
        return _cmp_lesser_remainder(a.args, a_length, b)
    if a_length > b_length:
        return -_cmp_lesser_remainder(b.args, b_length, a)
    for index in range(a_length - 1, -1, -1):
        arg_cmp = _cmp_ordinal(a.args[index], b.args[index])
        if arg_cmp == 0:
            continue
        if index == 0:
            return arg_cmp
        if arg_cmp < 0:
            return _cmp_lesser_remainder(a.args, index, b)
        return -_cmp_lesser_remainder(b.args, index, a)
    return 0


def _without_finite_tail(ordinal: Ordinal) -> tuple[Ordinal, int]:
    if ordinal.terms and _is_veblen_one(ordinal.terms[-1][0]):
        _, tail = ordinal.terms[-1]
        return Ordinal._unchecked(ordinal.terms[:-1]), tail
    return ordinal, 0


def _with_finite_tail(core: Ordinal, tail: int) -> Ordinal:
    _require_int_at_least(tail, 0, "tail")
    if tail == 0:
        return core
    # The core was stripped of its smallest possible principal term.
    return Ordinal._unchecked((*core.terms, (VEBLEN_ONE, tail)))


def _repair_fixed_point_tail(args: tuple[Ordinal, ...]) -> Veblen:
    core, tail = _without_finite_tail(args[0])
    context = args[1:]
    core_veblen = Veblen((core, *context))
    if core_veblen.is_preferred:
        return Veblen(args) if tail else core_veblen
    return Veblen((_with_finite_tail(core, tail + 1), *context))


def _undo_fixed_point_tail_repair(args: tuple[Ordinal, ...]) -> tuple[Ordinal, ...]:
    core, tail = _without_finite_tail(args[0])
    if not tail:
        return args
    context = args[1:]
    if Veblen((core, *context)).is_preferred:
        return args
    return (_with_finite_tail(core, tail - 1), *context)


class FinitaryVeblenEncoder:
    def __init__(self) -> None:
        self.prime_helper = PrimeIndexHelper()
        self._ordinal_cache: dict[int, Ordinal] = {}

    def factorize(self, n: int) -> list[tuple[int, int]]:
        return self.prime_helper.factorize(n)

    def prime_index(self, p: int) -> int:
        return self.prime_helper.prime_index(p)

    def _split_argument_codes(self, index: int) -> dict[int, int]:
        _require_int_at_least(index, 1, "index")

        argument_codes: dict[int, int] = {}
        for p, exp in self.factorize(index):
            source_index = self.prime_index(p)
            argument_index = 0
            odd_part = source_index
            while odd_part % 2 == 0:
                argument_index += 1
                odd_part //= 2
            child_index = (odd_part + 1) // 2
            child_prime = self.prime_helper.prime_at_index(child_index)
            argument_codes[argument_index] = argument_codes.get(argument_index, 1) * child_prime**exp
        return argument_codes

    def _veblen_from_index(self, index: int) -> Veblen:
        _require_int_at_least(index, 1, "index")

        argument_codes = self._split_argument_codes(index)
        args = [ZERO] * (max(argument_codes, default=0) + 1)
        for argument_index, code in argument_codes.items():
            args[argument_index] = self.ordinal(code)
        return _repair_fixed_point_tail(tuple(args))

    def _encode_child_code_at_argument(self, code: int, argument_index: int) -> int:
        _require_int_at_least(code, 1, "code")
        _require_int_at_least(argument_index, 0, "argument_index")

        encoded = 1
        for p, exp in self.factorize(code):
            child_index = self.prime_index(p)
            source_index = (2**argument_index) * (2 * child_index - 1)
            encoded *= self.prime_helper.prime_at_index(source_index) ** exp
        return encoded

    def _index_from_veblen(self, veblen: Veblen) -> int:
        if not veblen.is_preferred:
            raise ValueError("Veblen node is not in preferred finitary Veblen normal form")

        raw_args = _undo_fixed_point_tail_repair(veblen.args)
        index = 1
        for argument_index, arg in enumerate(raw_args):
            index *= self._encode_child_code_at_argument(self.natural(arg), argument_index)
        return index

    def ordinal(self, n: int) -> Ordinal:
        _require_int_at_least(n, 1, "n")

        cached = self._ordinal_cache.get(n)
        if cached is not None:
            return cached

        terms: list[Term] = []
        for p, exp in self.factorize(n):
            index = self.prime_index(p)
            terms.append((self._veblen_from_index(index), exp))
        # Distinct prime factors decode to distinct principal terms.
        if len(terms) > 1:
            terms.sort(key=cmp_to_key(lambda a, b: _cmp_veblen(a[0], b[0])), reverse=True)
        ordinal = Ordinal._unchecked(tuple(terms))
        self._ordinal_cache[n] = ordinal
        return ordinal

    def natural(self, ordinal: Ordinal) -> int:
        n = 1
        for veblen, coeff in ordinal.terms:
            index = self._index_from_veblen(veblen)
            n *= self.prime_helper.prime_at_index(index) ** coeff
        return n
