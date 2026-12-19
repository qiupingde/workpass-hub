#!/usr/bin/env python3
"""Count face attendance policy modes in an explicitly selected SQLite database.

Read-only preflight only. A missing policy defaults to review in this code version; older running services
may treat it differently. It does not change policy or establish whether anyone
has clocked in.
"""
import argparse
from contextlib import closing
import json
import sqlite3
import sys
from pathlib import Path


def audit(path: Path) -> dict:
    resolved = path.resolve(strict=True)
    if not resolved.is_file():
        raise ValueError('Database must be an existing file.')
    with closing(sqlite3.connect(resolved.as_uri() + '?mode=ro', uri=True)) as connection:
        connection.execute('PRAGMA query_only=ON')
        connection.execute('BEGIN')  # Keep all aggregate queries on one SQLite snapshot.
        tables = {r[0] for r in connection.execute(
            "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('hr_company','hr_attendance_face_policy')"
        )}
        if tables != {'hr_company', 'hr_attendance_face_policy'}:
            raise ValueError('Required company or face-policy table is missing; verify migrations first.')
        total, missing, automatic, review, invalid = connection.execute(
            """SELECT COUNT(DISTINCT c.id),
                COALESCE(SUM(CASE WHEN p.company_id IS NULL THEN 1 ELSE 0 END), 0),
                COALESCE(SUM(CASE WHEN p.company_id IS NOT NULL AND p.mode='automatic' THEN 1 ELSE 0 END), 0),
                COALESCE(SUM(CASE WHEN p.company_id IS NOT NULL AND p.mode='review' THEN 1 ELSE 0 END), 0),
                COALESCE(SUM(CASE WHEN p.company_id IS NOT NULL AND (p.mode IS NULL OR p.mode NOT IN ('automatic','review')) THEN 1 ELSE 0 END), 0)
               FROM hr_company c LEFT JOIN hr_attendance_face_policy p ON p.company_id=c.id"""
        ).fetchone()
        orphaned = connection.execute(
            'SELECT COUNT(*) FROM hr_attendance_face_policy p WHERE NOT EXISTS (SELECT 1 FROM hr_company c WHERE c.id=p.company_id)'
        ).fetchone()[0]
        duplicated = connection.execute(
            'SELECT COUNT(*) FROM (SELECT company_id FROM hr_attendance_face_policy GROUP BY company_id HAVING COUNT(*)>1)'
        ).fetchone()[0]
        return {'companies': total, 'unconfigured_default_review': missing,
                'explicit_automatic': automatic, 'explicit_review': review,
                'invalid_policy': invalid, 'orphaned_policy': orphaned,
                'duplicate_company_policy': duplicated,
                'attention_required': bool(automatic or invalid or orphaned or duplicated),
                'scope': 'SQLite only; missing policy defaults to review in this code version; older services may differ; no live attendance validation'}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('database', type=Path, help='Existing SQLite database file (opened read-only)')
    args = parser.parse_args()
    try:
        result = audit(args.database)
    except (OSError, sqlite3.Error, ValueError) as error:
        print('Face policy audit failed: ' + str(error), file=sys.stderr)
        return 2
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 1 if result['attention_required'] else 0


if __name__ == '__main__':
    sys.exit(main())
