import gc
import unittest
import weakref

import buchholz
import buchholz_1
import ebocf
from admissible_index import TERM_CACHE_SIZE
from encoder_registry import ENCODER_SPECS


class EncoderQueryTests(unittest.TestCase):
    def test_inverse_in_an_independent_encoder(self):
        for spec in ENCODER_SPECS.values():
            source, target = spec.factory(), spec.factory()
            for n in (1, 2 * 3**2 * 101, 5003):
                with self.subTest(encoder=spec.name, n=n):
                    self.assertEqual(target.natural(source.ordinal(n)), n)


class CollapsingEncoderTests(unittest.TestCase):
    # The last field is a raw argument admissible at level one but not zero.
    cases = (
        (buchholz_1, 0, 1, 11),
        (buchholz, 0, 1, 11),
        (ebocf, ebocf.ZERO, ebocf.ONE, 17),
    )

    def test_support_includes_arguments_inside_ordinal_levels(self):
        level = ebocf.psi(ebocf.ZERO, ebocf.OMEGA)
        value = ebocf.psi(level, ebocf.ZERO)
        self.assertIn(ebocf.OMEGA, ebocf.support(ebocf.ZERO, value))

    def test_omega_powers_preserve_tails_and_fixed_point_factors(self):
        for module, zero, one, _ in self.cases:
            with self.subTest(encoder=module.__name__):
                def term(level, arg, coeff=1):
                    return module.Principal(level, arg), coeff

                make = module.Ordinal.from_legal_terms
                arg = make([term(one, module.OMEGA, 2), term(one, module.ZERO, 3), term(zero, module.ZERO, 4)])
                self.assertEqual(make([term(one, arg)]).to_latex(), r"\Omega^{\Omega2+3}\omega^{4}")
                epsilon = make([term(zero, module.OMEGA)])
                self.assertEqual(make([term(one, epsilon)]).to_latex(), r"\Omega" + epsilon.to_latex())

    def test_raw_and_legal_argument_codes_have_distinct_inverses(self):
        # Mixed levels, including an ordinal-valued level in EBOCF.
        n = 3**2 * 11 * 617
        for module, _, _, _ in self.cases:
            with self.subTest(encoder=module.__name__):
                factory = ENCODER_SPECS[module.__name__].factory
                source, target = factory(), factory()
                # Rebuild the sum so the inverse has no cached raw code.
                raw = module.Ordinal.raw_from_terms(source.raw_decode(n).terms)
                legal = source.argument_decode(n)
                self.assertNotEqual(raw, legal)
                self.assertEqual(target.raw_code(raw), n)
                self.assertEqual(target.argument_code(legal), n)

    def test_raw_decode_releases_evicted_ordinals(self):
        encoder = buchholz.BuchholzOrdinalEncoder()
        # This finite ordinal cannot be a child of any of the smaller codes.
        ref = weakref.ref(encoder.raw_decode(2**20))
        for n in range(1, TERM_CACHE_SIZE + 1):
            encoder.raw_decode(n)
        gc.collect()
        self.assertIsNone(ref())

    def test_buchholz_raw_codes_are_specific_to_the_notation(self):
        single = buchholz_1.Buchholz1OrdinalEncoder()
        general = buchholz.BuchholzOrdinalEncoder()
        # The same ψ₁(1) has different prime indices in the two pairings.
        decoded = single.raw_decode(7)
        general.prime_table_admissible_raw_codes(20)
        for term in (decoded, buchholz_1.Ordinal.raw_from_terms(decoded.terms)):
            self.assertEqual(general.admissible_rank(0, term), 12)
            self.assertEqual(general.raw_code(term), 13)
            self.assertEqual(single.raw_code(term), 7)
            self.assertEqual(single.admissible_rank(0, term), 7)

    def test_prefix_and_sparse_queries_against_direct_scan(self):
        for module, zero, _, _ in self.cases:
            with self.subTest(encoder=module.__name__):
                factory = ENCODER_SPECS[module.__name__].factory
                reference, sparse, inverse = factory(), factory(), factory()
                codes = [
                    n for n in range(1, 800)
                    if module.is_admissible(zero, reference.raw_decode(n))
                ]
                self.assertEqual(reference.prime_table_admissible_raw_codes(len(codes)), codes)
                # Approach checkpoints from either side, then revisit a rank.
                ranks = [197, 202, 501, 499, 200, 197]
                for rank in ranks:
                    argument = sparse.admissible_unrank(zero, rank)
                    self.assertEqual(sparse.raw_code(argument), codes[rank - 1])
                    self.assertEqual(inverse.admissible_rank(zero, argument), rank)

    def test_known_raw_code_does_not_imply_admissibility_at_another_level(self):
        for module, zero, one, code in self.cases:
            with self.subTest(encoder=module.__name__):
                encoder = ENCODER_SPECS[module.__name__].factory()
                argument = encoder.raw_decode(code)
                rank = encoder.admissible_rank(one, argument)
                self.assertEqual(encoder.admissible_unrank(one, rank), argument)
                encoder.prime_table_admissible_raw_codes(100)
                with self.assertRaises(ValueError):
                    encoder.admissible_rank(zero, argument)
                raw = module.Ordinal.raw_from_terms([(module.Principal(zero, argument), 1)])
                with self.assertRaises(ValueError):
                    encoder.natural(raw)
