"""Report exact synthetic title extraction; failures are expected in this probe."""
import sys

import pdfplumber
from pypdf import PdfReader

expected = [
    ("bn", "বেতন বিবরণী"),
    ("th", "สลิปเงินเดือน"),
    ("hi", "वेतन पर्ची"),
    ("my", "လစာရှင်းတမ်း"),
    ("ta", "ஊதிய விவரம்"),
]
reader = PdfReader(sys.argv[1])
with pdfplumber.open(sys.argv[1]) as pdf:
    if len(reader.pages) != len(expected) or len(pdf.pages) != len(expected):
        raise ValueError("unexpected page count")
    for (language, title), page, plumber_page in zip(expected, reader.pages, pdf.pages):
        a, b = page.extract_text(), plumber_page.extract_text()
        print(f"{language}: pypdf={title in a} pdfplumber={title in b} "
              f"nul={a.count(chr(0))}/{b.count(chr(0))} "
              f"amount={'1,500.00' in a}/{'1,500.00' in b} "
              f"actual_text={b'/ActualText' in page.get_contents().get_data()}")
