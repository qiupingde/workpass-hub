import sys
import unittest
import xml.etree.ElementTree as ET
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'docs/requirements-acceptance-2026-10-29'))
from w3_provenance import supplementary_source, match_supplementary_images, W

class SupplementalSourceTests(unittest.TestCase):
    def setUp(self):
        self.table = ET.fromstring(f'<tbl xmlns="{W[1:-1]}"><tr><tc><p>PAY-024 P2</p></tc><tc><p>Map and preview</p></tc><tc><p>S16</p></tc></tr></tbl>')
        self.check = {'id': 'PAY-024', 'originalSourceRef': 'W3:T01:R001', 'originalRequirement': 'Map and preview'}

    def test_matching_row_has_id_text_and_source(self):
        row = supplementary_source(self.check, [self.table])
        self.assertTrue(row['idMatches'])
        self.assertTrue(row['textMatchesIgnoringWhitespace'])
        self.assertEqual(row['documentSource'], 'S16')

    def test_changed_text_or_wrong_id_is_not_verified(self):
        self.assertFalse(supplementary_source({**self.check, 'originalRequirement': 'Different'}, [self.table])['textMatchesIgnoringWhitespace'])
        self.assertFalse(supplementary_source({**self.check, 'id': 'PAY-025'}, [self.table])['idMatches'])

    def test_missing_or_invalid_reference_does_not_match(self):
        for ref in ['W3:T01:R002', 'W3:T00:R001', 'W3:T01:R000', 'W3:Tbad:R001']:
            self.assertFalse(supplementary_source({**self.check, 'originalSourceRef': ref}, [self.table])['rowFound'])
        self.assertIsNone(supplementary_source({**self.check, 'originalSourceRef': 'W2:T01:R001'}, [self.table]))

class SupplementalImageTests(unittest.TestCase):
    def test_one_to_one_and_missing_or_duplicate_images(self):
        shots = [{'id': 'S01', 'sha256': 'a'}, {'id': 'S02', 'sha256': 'b'}]
        media = [{'path': 'one', 'sha256': 'a'}, {'path': 'two', 'sha256': 'b'}]
        _, missing, unmatched = match_supplementary_images(media, shots)
        self.assertEqual((missing, unmatched), ([], []))
        _, missing, unmatched = match_supplementary_images([media[0], media[0], {'path': 'other', 'sha256': 'c'}], shots)
        self.assertEqual(missing, ['S01', 'S02'])
        self.assertEqual(unmatched, ['other'])

    def test_duplicate_source_hash_is_ambiguous(self):
        _, missing, unmatched = match_supplementary_images([{'path': 'one', 'sha256': 'a'}], [{'id': 'S01', 'sha256': 'a'}, {'id': 'S02', 'sha256': 'a'}])
        self.assertEqual(missing, [])
        self.assertEqual(unmatched, ['one'])

if __name__ == '__main__':
    unittest.main()
