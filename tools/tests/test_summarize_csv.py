import contextlib
import io
from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from summarize_csv import read_rows, summarize


class SummaryTests(unittest.TestCase):
    def report(self, text):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'test.csv'
            path.write_text(text, encoding='utf-8-sig')
            rows = read_rows(path)
        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            summarize(rows)
        return rows, output.getvalue()

    def test_bom_sorting_stale_boundary_gaps_missing_and_door(self):
        rows, report = self.report(
            'received_iso,latency_ms,t_air,door\n'
            '2026-12-07T00:00:06Z,0,3,0\n'
            '2026-12-07T00:00:00Z,60000,1,0\n'
            '2026-12-07T00:00:03Z,0,,1\n'
            '2026-12-07T00:01:36Z,60001,999,1\n'
            '2026-12-07T00:03:07Z,0,NaN,1\n')
        self.assertFalse(rows[0][2])
        self.assertTrue(rows[3][2])
        self.assertIn('2026-12-07 07:00:00', report)
        self.assertIn('1 (20.00%)', report)
        self.assertIn('1 ช่วง;', report)
        self.assertIn('1 ครั้ง', report)
        self.assertIn('3.0 วินาที', report)
        air = next(line for line in report.splitlines() if line.startswith('t_air'))
        self.assertEqual(air.split()[1:], ['1.000', '2.000', '3.000', '50.00'])

    def test_empty_and_all_stale(self):
        self.assertIn('ไม่มีข้อมูล', self.report('received_iso\n')[1])
        report = self.report('received_iso,latency_ms\n2026-12-07T00:00:00Z,60001\n')[1]
        self.assertIn('N/A', report)

    def test_invalid_header_and_timestamp(self):
        for text in ['other\n', 'received_iso\ninvalid\n', 'received_iso\n2026-12-07T00:00:00\n']:
            with self.subTest(text=text), self.assertRaises(ValueError):
                self.report(text)


if __name__ == '__main__':
    unittest.main()
