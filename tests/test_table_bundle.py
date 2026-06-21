import json
import shutil
import subprocess
import unittest
from pathlib import Path

from encoder_registry import ENCODER_SPECS, create_table_encoder
from ordinal_bundle import OrdinalTable, encode_bundle


class TableBundleTests(unittest.TestCase):
    @unittest.skipUnless(shutil.which("node"), "Node.js is required to exercise the website reader")
    def test_website_reconstructs_orders_heights_and_admissibility(self):
        maximum = 1000
        tables = {}
        expected = {}
        for name, spec in ENCODER_SPECS.items():
            encoder = create_table_encoder(spec, maximum)
            primes = encoder.prime_helper.primes_up_to(maximum)
            order = spec.ordinal_order([encoder.ordinal(prime) for prime in primes])
            heights_by_rank = [30 + rank // 4 % 7 for rank in range(len(primes))]
            raw_codes = (
                encoder.prime_table_admissible_raw_codes(len(primes))
                if hasattr(encoder, "prime_table_admissible_raw_codes")
                else None
            )
            tables[name] = OrdinalTable(
                [primes[rank] for rank in order],
                [heights_by_rank[rank] for rank in order],
                raw_codes,
            )
            expected[name] = {
                "order": order,
                "heights": heights_by_rank,
                "rawCodes": raw_codes,
            }

        source = """
            import {readFileSync} from "node:fs";
            import {encoders} from "./docs/encoders.js";
            import {decodeTableBundle} from "./docs/table_bundle.js";

            const bytes = readFileSync(0);
            const bundle = decodeTableBundle(new Uint8Array(bytes).buffer);
            const {primeIndex} = bundle;
            const entries = {};
            for (const {name} of encoders) {
              entries[name] = {notation: await import(`./docs/notations/${name}.js`)};
            }
            const result = {};
            for (const {name} of encoders.toReversed()) {
              const {ordinalRanks, heightByRank, admissibleData} = bundle.table(name, entries);
              result[name] = {
                order: Array.from(ordinalRanks),
                heights: Array.from(heightByRank),
                rawCodes: admissibleData ? Array.from(admissibleData.checkpoints.subarray(1)) : null,
              };
            }
            const primes = Array.from(primeIndex.primesUpTo(primeIndex.maximum));
            process.stdout.write(JSON.stringify({result, primes, maximum: primeIndex.maximum}));
        """
        output = subprocess.check_output(
            ["node", "--input-type=module", "-e", source],
            input=encode_bundle(dict(reversed(tables.items())), maximum),
            cwd=Path(__file__).resolve().parents[1],
        )
        decoded = json.loads(output)
        self.assertEqual(decoded["result"], expected)
        self.assertEqual(decoded["primes"], primes)
        self.assertEqual(decoded["maximum"], maximum)
