"""LaTeX arithmetic shared by the collapsing ordinal notations."""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass


def with_coefficient_latex(latex: str, coeff: int) -> str:
    if coeff < 1:
        raise ValueError("coeff must be >= 1")
    return latex if coeff == 1 else f"{latex}{coeff}"


@dataclass(frozen=True)
class RenderedOrdinal:
    latex: str
    finite_nat: int | None = None

    @classmethod
    def finite(cls, n: int) -> RenderedOrdinal:
        if n < 0:
            raise ValueError("n must be >= 0")
        return cls(str(n), n)

    def is_zero(self) -> bool:
        return self.finite_nat == 0

    def is_one(self) -> bool:
        return self.finite_nat == 1

    def one_plus(self) -> RenderedOrdinal:
        # Left addition of 1 leaves every infinite ordinal unchanged.
        if self.finite_nat is None:
            return self
        return RenderedOrdinal.finite(self.finite_nat + 1)

    def with_coefficient(self, coeff: int) -> RenderedOrdinal:
        if coeff == 1:
            return self
        if self.finite_nat is None:
            return RenderedOrdinal(with_coefficient_latex(self.latex, coeff))
        if coeff < 1:
            raise ValueError("coeff must be >= 1")
        return RenderedOrdinal.finite(self.finite_nat * coeff)

    @classmethod
    def sum(cls, parts: Iterable[RenderedOrdinal]) -> RenderedOrdinal:
        """Join descending terms and combine their finite tail."""
        finite_total = 0
        nonfinite_parts: list[str] = []
        for part in parts:
            if part.finite_nat is None:
                nonfinite_parts.append(part.latex)
            else:
                finite_total += part.finite_nat
        if not nonfinite_parts:
            return cls.finite(finite_total)
        if finite_total:
            nonfinite_parts.append(str(finite_total))
        return cls("+".join(nonfinite_parts))

    @classmethod
    def monomial(cls, base: str, exponent: RenderedOrdinal, omega_power: RenderedOrdinal) -> RenderedOrdinal:
        """Render a base power multiplied by the trailing power of omega."""
        if exponent.is_zero():
            return omega_power
        head = base if exponent.is_one() else f"{base}^{{{exponent.latex}}}"
        return cls(head if omega_power.is_one() else head + omega_power.latex)
