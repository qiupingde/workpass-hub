import hashlib
from contextlib import closing
import json
import sqlite3
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[1] / 'scripts' / 'audit_face_policy_sqlite.py'


class FacePolicyPreflightTest(unittest.TestCase):
    def run_audit(self, database):
        return subprocess.run([sys.executable, str(SCRIPT), str(database)], text=True, capture_output=True)

    def test_counts_without_writing_or_exposing_company_names(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'synthetic.db'
            with closing(sqlite3.connect(path)) as db:
                db.executescript("""
                    CREATE TABLE hr_company (id TEXT PRIMARY KEY, name TEXT);
                    CREATE TABLE hr_attendance_face_policy (company_id TEXT PRIMARY KEY, mode TEXT);
                    INSERT INTO hr_company VALUES ('1','Private Company One'),('2','Private Company Two'),('3','Private Company Three');
                    INSERT INTO hr_attendance_face_policy VALUES ('2','automatic'),('3','review');
                """)
            before = hashlib.sha256(path.read_bytes()).digest()
            result = self.run_audit(path)
            self.assertEqual(result.returncode, 1, result.stderr)
            report = json.loads(result.stdout)
            self.assertEqual([report[k] for k in ('companies','unconfigured_default_review','explicit_automatic','explicit_review','invalid_policy')], [3,1,1,1,0])
            self.assertTrue(report['attention_required'])
            self.assertNotIn('Private Company', result.stdout)
            self.assertEqual(before, hashlib.sha256(path.read_bytes()).digest())

    def test_only_review_mode_needs_no_automatic_risk_attention(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'review.db'
            with closing(sqlite3.connect(path)) as db:
                db.executescript("CREATE TABLE hr_company (id TEXT); CREATE TABLE hr_attendance_face_policy (company_id TEXT, mode TEXT); INSERT INTO hr_company VALUES ('1'); INSERT INTO hr_attendance_face_policy VALUES ('1','review');")
            result = self.run_audit(path)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertFalse(json.loads(result.stdout)['attention_required'])

    def test_unconfigured_company_defaults_to_review(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'unconfigured.db'
            with closing(sqlite3.connect(path)) as db:
                db.executescript("CREATE TABLE hr_company (id TEXT); CREATE TABLE hr_attendance_face_policy (company_id TEXT, mode TEXT); INSERT INTO hr_company VALUES ('1');")
            result = self.run_audit(path)
            self.assertEqual(result.returncode, 0, result.stderr)
            report = json.loads(result.stdout)
            self.assertEqual(report['unconfigured_default_review'], 1)
            self.assertFalse(report['attention_required'])

    def test_missing_file_is_not_created_and_missing_migration_fails(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'missing.db'
            self.assertEqual(self.run_audit(path).returncode, 2)
            self.assertFalse(path.exists())
            with closing(sqlite3.connect(path)) as db:
                db.execute('CREATE TABLE hr_company (id TEXT)')
                db.commit()
            self.assertEqual(self.run_audit(path).returncode, 2)

    def test_invalid_mode_is_visible_and_fails_preflight(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'invalid.db'
            with closing(sqlite3.connect(path)) as db:
                db.executescript("CREATE TABLE hr_company (id TEXT); CREATE TABLE hr_attendance_face_policy (company_id TEXT, mode TEXT); INSERT INTO hr_company VALUES ('1'); INSERT INTO hr_attendance_face_policy VALUES ('1','broken');")
            result = self.run_audit(path)
            self.assertEqual(result.returncode, 1)
            self.assertEqual(json.loads(result.stdout)['invalid_policy'], 1)

    def test_orphaned_and_duplicate_policies_fail_preflight(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'synthetic.db'
            with closing(sqlite3.connect(path)) as db:
                db.executescript("CREATE TABLE hr_company (id TEXT); CREATE TABLE hr_attendance_face_policy (company_id TEXT, mode TEXT); INSERT INTO hr_company VALUES ('1'); INSERT INTO hr_attendance_face_policy VALUES ('1','review'),('1','automatic'),('foreign','review');")
            result = self.run_audit(path)
            self.assertEqual(result.returncode, 1)
            report = json.loads(result.stdout)
            self.assertEqual(report['orphaned_policy'], 1)
            self.assertEqual(report['duplicate_company_policy'], 1)


if __name__ == '__main__':
    unittest.main()
