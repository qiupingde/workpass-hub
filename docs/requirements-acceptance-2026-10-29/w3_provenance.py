"""Verify a supplemental checklist row without asserting it is an original user requirement."""
import re

W = '{http://schemas.openxmlformats.org/wordprocessingml/2006/main}'

def normalize(value):
    return re.sub(r'\s+', '', value or '')

def supplementary_source(checkpoint, tables):
    ref = checkpoint['originalSourceRef']
    match = re.fullmatch(r'W3:T(\d+):R(\d+)', ref)
    if not match:
        return ({'ref': ref, 'rowFound': False, 'idMatches': False, 'textMatchesIgnoringWhitespace': False}
                if ref.startswith('W3:') else None)
    table_num, row_num = map(int, match.groups())
    try:
        if table_num < 1 or row_num < 1:
            raise IndexError()
        cells = tables[table_num - 1].findall(W + 'tr')[row_num - 1].findall(W + 'tc')
        if len(cells) < 3:
            raise IndexError()
        first, wording, source = (''.join(cell.itertext()) for cell in cells[:3])
    except IndexError:
        return {'ref': ref, 'rowFound': False, 'idMatches': False, 'textMatchesIgnoringWhitespace': False}
    return {
        'ref': ref, 'rowFound': True, 'rowIdAndPriority': first,
        'currentText': wording, 'documentSource': source,
        'idMatches': bool(re.fullmatch(re.escape(checkpoint['id']) + r'P\d+', normalize(first))),
        'textMatchesIgnoringWhitespace': normalize(wording) == normalize(checkpoint['originalRequirement']),
    }


def match_supplementary_images(media, shots):
    """Report unmatched and repeated source images; never infer visual equivalence."""
    shots_by_hash = {}
    for shot in shots:
        shots_by_hash.setdefault(shot['sha256'], []).append(shot['id'])
    matched = [{**image, 'matchesScreenshotIds': shots_by_hash.get(image['sha256'], [])} for image in media]
    ids = [sid for image in matched for sid in image['matchesScreenshotIds']]
    missing = [shot['id'] for shot in shots if ids.count(shot['id']) != 1]
    unmatched = [image['path'] for image in matched if len(image['matchesScreenshotIds']) != 1]
    return matched, missing, unmatched
