import json
import shutil
import subprocess
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from admissible_index import _local_checkpoints
from encoder_registry import ENCODER_SPECS
from generate_index_data import (
    COLLAPSING_ENCODERS, DEFAULT_MAXIMUM, PRIME_FILENAME, generate_prime_index, small_primes,
)


ROOT = Path(__file__).resolve().parents[1]


@unittest.skipUnless(shutil.which("node"), "Node.js is required to exercise the website indexes")
class IndexDataTests(unittest.TestCase):
    def test_published_index_endpoints(self):
        endpoints = [9_999_999_967, DEFAULT_MAXIMUM]
        source = """
            import assert from "node:assert/strict";
            import {readFileSync} from "node:fs";
            import {gunzipSync} from "node:zlib";
            import {encoders} from "./docs/encoders.js";
            import {decodeAdmissibleData, decodePrimeIndexData} from "./docs/natural_number_encoding.js";

            function read(name) {
              const bytes = readFileSync(`docs/data/indexes/${name}.bin.gz`);
              return Uint8Array.from(gunzipSync(bytes)).buffer;
            }
            const [lastPrime, maximum] = JSON.parse(readFileSync(0));
            const primes = decodePrimeIndexData(read("prime_index"));
            assert.equal(primes.maximum, maximum);
            assert.equal(primes.maximumRank, 455_052_511);
            assert.equal(primes.primeAtIndex(primes.maximumRank), lastPrime);
            assert.equal(primes.primeIndex(lastPrime), primes.maximumRank);
            assert.equal(primes.nextPrime(lastPrime), null);
            const result = {};
            for (const {name, admissibilityIndex} of encoders) {
              const api = await import(`./docs/notations/${name}.js`);
              const data = admissibilityIndex ? decodeAdmissibleData(read(name + "_admissible")) : undefined;
              if (data) assert.equal(data.maximumRank, primes.maximumRank, name);
              const forward = api.createEncoder(primes, data), inverse = api.createEncoder(primes, data);
              result[name] = [lastPrime, maximum].map(n => {
                const value = forward.ordinal(n);
                assert.equal(inverse.natural(structuredClone(value)), n);
                return api.toLatex(value);
              });
            }
            process.stdout.write(JSON.stringify(result));
        """
        output = subprocess.check_output(
            ["node", "--input-type=module", "-e", source],
            input=json.dumps(endpoints).encode(),
            cwd=ROOT,
        )
        actual = json.loads(output)
        self.assertEqual(actual.keys(), ENCODER_SPECS.keys())
        for name, spec in ENCODER_SPECS.items():
            encoder = spec.factory()
            self.assertEqual(actual[name], [encoder.ordinal(n).to_latex() for n in endpoints], name)

    def test_generated_indexes_match_dense_enumeration(self):
        source = """
            import assert from "node:assert/strict";
            import {readFileSync} from "node:fs";
            import {gunzipSync} from "node:zlib";
            import {admissibleCodes} from "./admissible_codes.js";
            import {
              createAdmissibleIndex, decodeAdmissibleData, decodePrimeIndexData,
            } from "./docs/natural_number_encoding.js";

            function read(name) {
              return Uint8Array.from(gunzipSync(readFileSync(name + ".bin.gz"))).buffer;
            }
            const primes = decodePrimeIndexData(read("prime_index"));
            const [dense, expected] = JSON.parse(readFileSync(0));
            for (const [i, p] of dense.entries()) {
              assert.equal(primes.primeIndex(p), i + 1);
              assert.equal(primes.primeAtIndex(i + 1), p);
              assert.equal(primes.previousPrime(p), dense[i - 1] ?? null);
              assert.equal(primes.nextPrime(p), dense[i + 1] ?? null);
            }
            for (const [name, codes] of Object.entries(expected)) {
              const {unpackRawPrincipal} = await import(`./docs/notations/${name}.js`);
              // Resuming generation partway through the range must give the same hits.
              const start = 123, bits = admissibleCodes(name, primes, start, codes.at(-1));
              const hits = new Set(codes);
              for (let n = start; n <= codes.at(-1); n++) {
                const i = n - start;
                assert.equal((bits[i >> 3] >> (i & 7)) & 1, Number(hits.has(n)));
              }

              const data = decodeAdmissibleData(read(name + "_admissible"));
              const index = () => createAdmissibleIndex(data, primes, n => n, unpackRawPrincipal, name === "ebocf");
              const forward = index(), inverse = index(), last = primes.maximumRank;
              for (let i = 0; i < last; i++) {
                assert.equal(forward.unrank(i + 1), codes[i]);
                assert.equal(inverse.rankOfAdmissible(codes[last - i - 1]), last - i);
              }
              assert.equal(inverse.rankOfAdmissible(codes[last]), null);
            }
        """
        # Run the generator in isolation so the test never reads or writes a local build cache.
        with TemporaryDirectory() as directory:
            root = Path(directory)
            for name in ("generate_admissibility_data.js", "admissible_codes.js"):
                shutil.copy(ROOT / name, root)
            shutil.copytree(ROOT / "docs", root / "docs", ignore=shutil.ignore_patterns("data"))
            maximum = 100003
            generate_prime_index(maximum, root)
            subprocess.run(
                ["node", "generate_admissibility_data.js", PRIME_FILENAME, ".", "1", *COLLAPSING_ENCODERS],
                cwd=root,
                stdout=subprocess.DEVNULL,
                check=True,
            )
            primes = small_primes(maximum)
            count = len(primes) + 1
            expected = {
                name: ENCODER_SPECS[name].factory().prime_table_admissible_raw_codes(count)
                for name in COLLAPSING_ENCODERS
            }
            for name, codes in expected.items():
                cached = root / "_admissibility" / f"{name}.00000.bin"
                ranks, checkpoints = _local_checkpoints(cached)
                for rank, code in zip(ranks, checkpoints, strict=True):
                    if rank <= count:
                        self.assertEqual(codes[rank - 1], code)
            subprocess.run(
                ["node", "--input-type=module", "-e", source],
                input=json.dumps([primes, expected]).encode(),
                cwd=root,
                check=True,
            )
