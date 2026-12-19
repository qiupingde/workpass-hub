#!/usr/bin/env python3
"""Check a synthetic bilingual payslip PDF without printing its private text."""
import argparse
import json
import re
import sys

import pdfplumber
from pypdf import PdfReader


def normalized(value: str) -> str:
    return re.sub(r"\s+", " ", value)


parser = argparse.ArgumentParser()
parser.add_argument("pdf")
parser.add_argument("--expected-amount", required=True)
args = parser.parse_args()
reader = PdfReader(args.pdf)
pypdf_text = " ".join(page.extract_text() or "" for page in reader.pages)
with pdfplumber.open(args.pdf) as document:
    plumber_text = " ".join(page.extract_text() or "" for page in document.pages)
results = {
    "pages": len(reader.pages),
    "english_title": "Payslip" in pypdf_text,
    "amount": args.expected_amount in pypdf_text,
    "pypdf_tamil_heading": "ஊதிய விவரம்" in normalized(pypdf_text),
    "pdfplumber_tamil_heading": "ஊதிய விவரம்" in normalized(plumber_text),
    "pypdf_null_count": pypdf_text.count(chr(0)),
    "pdfplumber_null_count": plumber_text.count(chr(0)),
}
print(json.dumps(results))
if not (
    results["pages"] > 0
    and results["english_title"]
    and results["amount"]
    and results["pypdf_tamil_heading"]
    and results["pdfplumber_tamil_heading"]
    and results["pypdf_null_count"] == 0
    and results["pdfplumber_null_count"] == 0
):
    sys.exit(1)
