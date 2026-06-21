import unittest
from math import prod

from generate_index_data import small_primes
from prime_index import PrimeIndexHelper


class PrimeIndexTests(unittest.TestCase):
    def test_factorization_is_independent_of_sieve_preparation(self):
        helper = PrimeIndexHelper()
        primes = helper.primes_up_to(100_000)
        # Repeated factors in the same trial group, across groups and in the final group.
        a, b, c = primes[134:137]
        for factors in ([(a, 2), (b, 1)], [(b, 1), (c, 2)], [(primes[-1], 2)]):
            n = prod(p**e for p, e in factors)
            with self.subTest(n=n):
                self.assertEqual(helper.factorize(n), factors)
                self.assertEqual(PrimeIndexHelper().factorize(n), factors)

    def test_sparse_rank_and_selection_match_the_sieve(self):
        helper = PrimeIndexHelper()
        for rank, prime in enumerate(small_primes(100_000), 1):
            self.assertEqual(helper.prime_index(prime), rank)
            self.assertEqual(helper.prime_at_index(rank), prime)
        # The square is the only odd multiple of this prime in its block.
        with self.assertRaises(ValueError):
            helper.prime_index(99_991**2)
