import unittest

from binary import BinaryVeblenEncoder
from finitary import FinitaryVeblenEncoder, _cmp_ordinal
from transfinitary import ONE, ZERO, Matrix, Ordinal, TransfinitaryVeblenEncoder


class VeblenTests(unittest.TestCase):
    def test_fixed_point_repair_shifts_the_entire_tail(self):
        # Both the fixed point and its successor need to move to avoid a collision.
        epsilon = (r"\omega^{\varepsilon_{0}+1}", r"\omega^{\varepsilon_{0}+2}")
        gamma = (r"\varphi_{\Gamma_{0}}(1)", r"\varphi_{\Gamma_{0}}(2)")
        for factory, codes, images in (
            (BinaryVeblenEncoder, (31, 79), epsilon),
            (FinitaryVeblenEncoder, (547, 1231), gamma),
            (TransfinitaryVeblenEncoder, (59, 139), epsilon),
            (TransfinitaryVeblenEncoder, (967, 2161), gamma),
        ):
            encoder = factory()
            for n, image in zip(codes, images, strict=True):
                with self.subTest(encoder=factory.__name__, n=n):
                    value = encoder.ordinal(n)
                    self.assertEqual(value.to_latex(), image)
                    self.assertEqual(encoder.natural(value), n)

    def test_finitary_gamma_boundary(self):
        # Γ₀ < φ_{Γ₀}(1) < Γ₁
        encoder = FinitaryVeblenEncoder()
        lower, middle, upper = map(encoder.ordinal, (17, 547, 43))
        self.assertLess(_cmp_ordinal(lower, middle), 0)
        self.assertLess(_cmp_ordinal(middle, upper), 0)

    def test_nested_transfinitary_position(self):
        position = ZERO
        for _ in range(3):
            position = Ordinal.from_terms([(Matrix(((position, ONE),)), 1)])
        encoder = TransfinitaryVeblenEncoder()
        self.assertEqual(encoder.ordinal(2477), position)
        self.assertEqual(encoder.natural(position), 2477)
