import json
import shutil
import subprocess
import unittest
from pathlib import Path

from encoder_registry import ENCODER_SPECS, create_table_encoder
from ordinal_bundle import OrdinalTable, encode_bundle, table_primes


class TableBundleTests(unittest.TestCase):
    def test_two_columns_require_an_even_number_of_primes(self):
        with self.assertRaises(ValueError):
            table_primes(5)

    @unittest.skipUnless(shutil.which("node"), "Node.js is required to exercise the website reader")
    def test_website_reconstructs_orders_heights_and_admissibility(self):
        maximum = 1000
        primes = table_primes(maximum)
        heights = [30 + rank // 4 for rank in range(len(primes))]
        tables = {}
        expected = {}
        for name, spec in ENCODER_SPECS.items():
            encoder = create_table_encoder(spec, maximum)
            order = spec.ordinal_order([encoder.ordinal(prime) for prime in primes])
            codes = getattr(encoder, "prime_table_admissible_raw_codes", None)
            raw_codes = codes(len(primes)) if codes else None
            tables[name] = OrdinalTable([heights[rank] for rank in order], raw_codes)
            expected[name] = {"order": order, "heights": heights, "rawCodes": raw_codes}

        source = """
            import {readFileSync} from "node:fs";
            import {encoders} from "./docs/encoders.js";
            import {decodeTableBundle} from "./docs/table_bundle.js";

            const bundle = decodeTableBundle(new Uint8Array(readFileSync(0)).buffer);
            const entries = {}, result = {};
            for (const {name} of encoders) {
              entries[name] = {notation: await import(`./docs/notations/${name}.js`)};
            }
            for (const {name} of encoders.toReversed()) {
              const {ordinalRanks, heightByRank, admissibleData} = bundle.table(name, entries);
              result[name] = {
                order: [...ordinalRanks],
                heights: [...heightByRank],
                rawCodes: admissibleData ? [...admissibleData.checkpoints.subarray(1)] : null,
              };
            }
            process.stdout.write(JSON.stringify(result));
        """
        output = subprocess.check_output(
            ["node", "--input-type=module", "-e", source],
            input=encode_bundle(dict(reversed(tables.items())), maximum),
            cwd=Path(__file__).resolve().parents[1],
        )
        self.assertEqual(json.loads(output), expected)
