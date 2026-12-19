// Application-owned OCR diagnostics. User names and document contents are never translated.
export const passportDiagnosticKeys: Record<string, string> = {
  'Input is too long; paste only the two MRZ lines.':
    'hr.passportDiagnostic.fa51d8dc559f1c60',
  'Multiple MRZ candidates detected; provide one passport at a time.':
    'hr.passportDiagnostic.58513ca644ac8954',
  'Whitespace removed and ASCII case normalized; no letter/digit substitutions.':
    'hr.passportDiagnostic.863e431659304328',
  'OCR spacing/case normalization is recorded for review.':
    'hr.passportDiagnostic.b0f6af0d31c56f14',
  'Invalid MRZ character or passport marker; check OCR letters, digits, names and filler characters.':
    'hr.passportDiagnostic.b068185c9c72c08f',
  'Name is empty; enter it manually.': 'hr.passportDiagnostic.b6aa106be342d837',
  'Name may be truncated; check the full name in the visual zone.':
    'hr.passportDiagnostic.b5dd02c56c07cdad',
  'Issuer or nationality code is incomplete.':
    'hr.passportDiagnostic.45d9c92c819f9e1a',
  'Passport number format needs manual review.':
    'hr.passportDiagnostic.120633390d0bf1e9',
  'Unrecognized MRZ sex code.': 'hr.passportDiagnostic.6f96f5a9fb21345f',
  'Sex is unspecified in the MRZ.': 'hr.passportDiagnostic.918ed907484814b7',
  'Date of birth': 'hr.passportDiagnostic.eb4c4e239122d42d',
  'Expiry date': 'hr.passportDiagnostic.70a46a7ef904269f',
  'Passport check digit is missing or the document uses an extended-number format; enter the full number manually.':
    'hr.passportDiagnostic.a1ba387752208bc9',
  'Passport number': 'hr.passportDiagnostic.0b5cb6ac48b3b65c',
  'Birth date': 'hr.passportDiagnostic.5164b245126a227b',
  Expiry: 'hr.passportDiagnostic.6956d81401b84d01',
  'Optional data': 'hr.passportDiagnostic.8d274e22314890da',
  Composite: 'hr.passportDiagnostic.8e3588157fcf8d7c',
  'Check digits check transcription only, not document authenticity or identity. Review all fields.':
    'hr.passportDiagnostic.bb96d9fff9e10c05',
  'Use a PNG or JPEG passport image.': 'hr.passportDiagnostic.fd32a2d7af5de116',
  'Image must be non-empty and at most 8 MB.':
    'hr.passportDiagnostic.38e6e53011708c6b',
  'Image signature does not match the selected file type.':
    'hr.passportDiagnostic.4b03af4a1b643f22',
  'Recognition cancelled': 'hr.passportDiagnostic.ceecb0bb852eba9e',
  'Unable to decode image': 'hr.passportDiagnostic.3e11d6824722448f',
  'Passport OCR requires a browser': 'hr.passportDiagnostic.213e5f85e52e8385',
  'Use a clear passport data page between 200 pixels wide and 32 megapixels.':
    'hr.passportDiagnostic.8cee73fdeaf9f4bb',
  'Browser canvas is unavailable': 'hr.passportDiagnostic.9e19276c0366ebf4',
  'OCR timed out; crop the MRZ more closely or enter it manually.':
    'hr.passportDiagnostic.d955164456b12eb0',
  '{field} is incomplete or contains non-numeric OCR characters; enter the date from the document.':
    'hr.passportDiagnostic.5daf889b004ae301',
  '{field} is not a valid calendar date.':
    'hr.passportDiagnostic.399ede88bdd77ff8',
  '{field} has a two-digit year; confirm the full year from the passport. Candidates are examples, not an inferred validity period.':
    'hr.passportDiagnostic.ef29aee6654490c2',
  '{field} is invalid for the selected century.':
    'hr.passportDiagnostic.3d1c51334dd2b7e4',
  'The century for {field} was supplied manually; compare it with the passport.':
    'hr.passportDiagnostic.fa0809a619ce193f',
  'TD3 requires two lines of exactly 44 characters; incomplete lines are not padded or truncated.':
    'hr.passportDiagnostic.c35a53488768ceb6',
  'Checksum failed or unavailable; review the source image.':
    'hr.passportDiagnostic.97f2e9c75176d052',
};
