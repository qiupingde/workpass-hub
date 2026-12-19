#!/usr/bin/env python3
"""Read-only audit of local SQLite rule storage before an old-server rollback."""
import argparse
import hashlib
import json
import sqlite3
from pathlib import Path


def audit(path: Path, show_company_ids: bool = False) -> dict:
    resolved = path.resolve(strict=True)
    if not resolved.is_file():
        raise ValueError('The database path must name a local file')
    connection = sqlite3.connect(resolved.as_uri() + '?mode=ro', uri=True)
    try:
        connection.execute('PRAGMA query_only=ON')
        rows = connection.execute(
            "SELECT company_id, kind, data_json FROM hr_notification_rule "
            "WHERE kind IN ('expiry', 'time', 'payroll', 'task', '_expiry_window_v1')"
        ).fetchall()
    finally:
        connection.close()

    grouped = {}
    duplicates = set()
    for company, kind, data in rows:
        bucket = grouped.setdefault(company, {})
        if kind in bucket:
            duplicates.add(company)
        bucket[kind] = data
    issues = []
    for company, values in grouped.items():
        problems = ['duplicate_rule_kind'] if company in duplicates else []
        parsed = {}
        for kind, value in values.items():
            try:
                obj = json.loads(value)
                if not isinstance(obj, dict):
                    raise ValueError('Expected an object')
                parsed[kind] = obj
            except (TypeError, ValueError):
                problems.append('invalid_json:' + kind)
        for kind in ('expiry', 'time', 'payroll', 'task'):
            main = parsed.get(kind)
            if main is None:
                continue
            suffix = '' if kind == 'expiry' else ':' + kind
            if 'expiryWindowDays' in main:
                problems.append('embedded_window_requires_normalization' + suffix)
            unknown = set(main) - {'enabled', 'importantDays', 'digestHour', 'recipients', 'expiryWindowDays'}
            if unknown:
                problems.append('unrecognized_main_fields' + suffix)
            recipients = main.get('recipients')
            if not (
                type(main.get('enabled')) is bool
                and type(main.get('importantDays')) is int
                and 0 <= main['importantDays'] <= 30
                and type(main.get('digestHour')) is int
                and 0 <= main['digestHour'] <= 23
                and isinstance(recipients, list)
                and len(recipients) <= 50
                and all(isinstance(v, str) and 1 <= len(v.encode('utf-16-le', 'surrogatepass')) // 2 <= 100 for v in recipients)
            ):
                problems.append('invalid_main_rule' + suffix)
            if 'expiryWindowDays' in main and not (
                type(main['expiryWindowDays']) is int and 0 <= main['expiryWindowDays'] <= 365
            ):
                problems.append('invalid_embedded_window' + suffix)
        main = parsed.get('expiry')
        extra = parsed.get('_expiry_window_v1')
        if extra is not None:
            days = extra.get('days')
            if set(extra) != {'days'} or type(days) is not int or not 0 <= days <= 365:
                problems.append('invalid_window_record')
            if main and 'expiryWindowDays' in main and main['expiryWindowDays'] != days:
                problems.append('conflicting_windows')
        if problems:
            issues.append({
                'companyFingerprint': hashlib.sha256(company.encode()).hexdigest()[:16],
                **({'companyId': company} if show_company_ids else {}),
                'issues': sorted(problems),
            })
    return {'companiesWithRules': len(grouped), 'companiesNeedingReview': len(issues), 'issues': issues}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('database', type=Path, help='Path to an existing local SQLite copy')
    parser.add_argument('--show-company-ids', action='store_true', help='Include internal company IDs in output')
    args = parser.parse_args()
    try:
        result = audit(args.database, args.show_company_ids)
    except (OSError, sqlite3.Error, ValueError) as error:
        parser.exit(1, f'Audit failed: {error}\n')
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 2 if result['companiesNeedingReview'] else 0


if __name__ == '__main__':
    raise SystemExit(main())
