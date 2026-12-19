import json
import sqlite3
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[1] / 'scripts' / 'audit-expiry-rule-compat.py'


class AuditTest(unittest.TestCase):
    def test_reports_legacy_and_corrupt_rules_without_writing_or_exposing_company_ids(self):
        with tempfile.TemporaryDirectory() as directory:
            db = Path(directory) / 'fixture.db'
            con = sqlite3.connect(db)
            con.execute('CREATE TABLE hr_notification_rule (company_id TEXT, kind TEXT, data_json TEXT)')
            base = {'enabled': True, 'importantDays': 7, 'digestHour': 9, 'recipients': []}
            records = [
                ('private-company-a', 'expiry', {**base, 'expiryWindowDays': 60}),
                ('private-company-a', '_expiry_window_v1', {'days': 45}),
                ('private-company-b', 'expiry', base),
                ('private-company-b', '_expiry_window_v1', {'days': 70}),
                ('private-company-c', 'expiry', {**base, 'importantDays': '7'}),
                ('private-company-d', '_expiry_window_v1', {'days': True}),
                ('private-company-e', 'task', {**base, 'expiryWindowDays': 30}),
                ('private-company-f', 'time', []),
                ('private-company-g', 'payroll', base),
                ('private-company-g', 'payroll', base),
            ]
            con.executemany('INSERT INTO hr_notification_rule VALUES (?, ?, ?)',
                            [(company, kind, json.dumps(data)) for company, kind, data in records])
            con.commit()
            con.close()
            before = db.read_bytes()
            result = subprocess.run([sys.executable, str(SCRIPT), str(db)], capture_output=True, text=True)
            self.assertEqual(result.returncode, 2, result.stderr)
            self.assertEqual(db.read_bytes(), before)
            self.assertNotIn('private-company', result.stdout)
            report = json.loads(result.stdout)
            self.assertEqual(report['companiesWithRules'], 7)
            self.assertEqual(report['companiesNeedingReview'], 6)
            problems = {issue for item in report['issues'] for issue in item['issues']}
            self.assertTrue({'embedded_window_requires_normalization', 'conflicting_windows', 'invalid_main_rule', 'invalid_window_record'} <= problems)
            self.assertTrue({'embedded_window_requires_normalization:task', 'invalid_json:time', 'duplicate_rule_kind'} <= problems)
            identified = subprocess.run([sys.executable, str(SCRIPT), str(db), '--show-company-ids'], capture_output=True, text=True)
            self.assertIn('private-company-a', identified.stdout)
            self.assertEqual(db.read_bytes(), before)

    def test_missing_file_is_not_created(self):
        with tempfile.TemporaryDirectory() as directory:
            target = Path(directory) / 'missing.db'
            result = subprocess.run([sys.executable, str(SCRIPT), str(target)], capture_output=True)
            self.assertEqual(result.returncode, 1)
            self.assertFalse(target.exists())

    def test_clean_rule_returns_success(self):
        with tempfile.TemporaryDirectory() as directory:
            db = Path(directory) / 'clean.db'
            con = sqlite3.connect(db)
            con.execute('CREATE TABLE hr_notification_rule (company_id TEXT, kind TEXT, data_json TEXT)')
            con.execute('INSERT INTO hr_notification_rule VALUES (?, ?, ?)',
                        ('clean', 'expiry', json.dumps({'enabled': True, 'importantDays': 7, 'digestHour': 9, 'recipients': []})))
            con.commit()
            con.close()
            result = subprocess.run([sys.executable, str(SCRIPT), str(db)], capture_output=True, text=True)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual(json.loads(result.stdout)['companiesNeedingReview'], 0)


if __name__ == '__main__':
    unittest.main()
