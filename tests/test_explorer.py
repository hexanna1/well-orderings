import shutil
import subprocess
import unittest
from pathlib import Path


@unittest.skipUnless(shutil.which("node"), "Node.js is required to exercise the website encoders")
class ExplorerTests(unittest.TestCase):
    def check_javascript(self, source):
        subprocess.run(
            ["node", "--input-type=module", "-e", source],
            cwd=Path(__file__).resolve().parents[1],
            check=True,
        )

    def test_nested_code_bounds_do_not_poison_the_cache(self):
        self.check_javascript("""
            import assert from "node:assert/strict";
            import {createSievedPrimeIndex} from "./docs/natural_number_encoding.js";
            import * as cantor from "./docs/notations/cantor.js";

            const primes = createSievedPrimeIndex(257);
            // 128 is in range as a natural number, but not as a prime index.
            const child = cantor.omegaPower(cantor.zero, 7), parent = cantor.omegaPower(child);
            const first = cantor.createEncoder(primes), second = cantor.createEncoder(primes);
            assert.equal(first.natural(parent), null);
            assert.equal(first.natural(child), 128);
            assert.equal(second.natural(child), 128);
            assert.equal(second.natural(parent), null);
        """)

    def test_collapsing_fundamental_sequences(self):
        self.check_javascript("""
            import assert from "node:assert/strict";
            import * as buchholz1 from "./docs/notations/buchholz_1.js";
            import * as ebocf from "./docs/notations/ebocf.js";

            function checkSingleOmega({zero, fsAt}, psi0, psi1) {
              const omega1 = psi1(zero), arg = psi1(omega1);
              assert.throws(() => psi0(psi0(omega1)), RangeError);
              const alpha = psi0(arg), twice = psi0(arg, 2);
              // Ω² has uncountable cofinality, so the sequence iterates ψ₀(ψ₁(γ)).
              let gamma = psi0(zero);
              for (let n = 0; n < 6; n += 1) {
                gamma = psi0(psi1(gamma));
                assert.deepEqual(fsAt(alpha, n), gamma);
                assert.deepEqual(fsAt(twice, n).terms, [...alpha.terms, ...gamma.terms]);
              }
            }

            checkSingleOmega(buchholz1, buchholz1.psi0, buchholz1.psi1);
            const {zero, psi, fsAt} = ebocf, one = psi(zero, zero);
            checkSingleOmega(ebocf, (arg, k) => psi(zero, arg, k), (arg) => psi(one, arg));

            // Ω at the limit index ω inherits countable cofinality.
            const omega = psi(zero, one), alpha = psi(zero, psi(omega, zero));
            for (let n = 0; n < 6; n += 1) {
              const level = psi(zero, zero, n);
              assert.deepEqual(fsAt(alpha, n), psi(zero, psi(level, zero)));
            }
        """)
