import json, os, pathlib, re, sqlite3

run_name = os.environ.get('QA_FIXTURE_NAME')
if run_name and not re.fullmatch(r'claim-withdraw-ui-\d{8}(?:-[a-z0-9]{1,12})?', run_name):
    raise SystemExit('Invalid isolated fixture name')
folder = pathlib.Path('work/business-journey-20261029') / (run_name or ('claim-discard-upload-v2-live' if os.environ.get('QA_WITH_PENDING') == '1' else 'claim-withdraw-attachment-v3-live' if os.environ.get('QA_WITH_ATTACHMENT') == '1' else 'claim-withdraw-live'))
fixture = json.loads((folder / 'private-fixture.json').read_text(encoding='utf8'))
database = str((folder / 'synthetic.db').resolve()).replace('\\', '/')
connection = sqlite3.connect('file:' + database + '?mode=ro', uri=True)
row = connection.execute('select status,reason,version,submitted_at,applicant_user_id from hr_claim_request where id=? and company_id=?', (fixture['claimId'], fixture['companyId'])).fetchone()
audit = connection.execute('select action,reason from hr_claim_audit where company_id=? and request_id=? order by version', (fixture['companyId'], fixture['claimId'])).fetchall()
ledger = connection.execute('select count(*) from hr_claim_ledger where company_id=? and request_id=?', (fixture['companyId'], fixture['claimId'])).fetchone()[0]
assert row and row[0] == 'withdrawn' and row[1] == 'Synthetic account changed' and row[3] is None and row[4] == 'withdraw-worker' and ledger == 0
assert audit[-1] == ('draft.discard', 'Synthetic account changed')
proof = {'synthetic': True, 'status': row[0], 'version': row[2], 'submitted': False, 'worker_binding_verified': True, 'last_audit_action': audit[-1][0], 'audit_reason_verified': True, 'quota_ledger_count': ledger}
if fixture.get('attachmentId'):
    attachment = connection.execute('select state from hr_claim_attachment where company_id=? and request_id=? and id=?', (fixture['companyId'], fixture['claimId'], fixture['attachmentId'])).fetchone()
    assert attachment and attachment[0] == 'active'
    saved = connection.execute('select draft_json from hr_claim_request where company_id=? and id=?', (fixture['companyId'], fixture['claimId'])).fetchone()
    assert fixture['attachmentId'] in json.loads(saved[0])['receipts'][0]['attachmentIds']
    proof['attachment_active'] = True
    proof['receipt_association_verified'] = True
    if os.environ.get('QA_VERIFY_UNLINK') == '1':
        assert [action for action, _ in audit] == ['draft.create', 'attachment.add', 'draft.edit', 'draft.edit', 'draft.edit', 'draft.discard']
        proof['unlink_relink_audits_verified'] = True
if fixture.get('pendingUploadId'):
    record = connection.execute('select f.state,f.storage_key from hr_claim_upload u join hr_claim_attachment f on f.storage_key=u.storage_key and f.company_id=u.company_id where u.id=? and u.company_id=? and u.request_id=?', (fixture['pendingUploadId'], fixture['companyId'], fixture['claimId'])).fetchone()
    assert record and record[0] == 'removed'
    stored = (folder / 'private-files' / record[1]).read_bytes()
    assert stored and b'Synthetic retained receipt' not in stored
    assert any(action == 'attachment.discardUpload' for action, _ in audit)
    proof['upload_discarded_with_audit'] = True
    proof['encrypted_copy_retained'] = True
(folder / 'proof.json').write_text(json.dumps(proof, indent=2) + '\n', encoding='utf8')
print(json.dumps(proof))
