#!/usr/bin/env python3
"""Extract text from a PDF using the bundled pypdf package.

Usage:
  python pdf_extract.py <file.pdf> [--pages 1-5]

Output is UTF-8 text with page markers. Exits non-zero on failure.
"""
import argparse
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)

try:
    from pypdf import PdfReader
except Exception as exc:  # pragma: no cover - startup diagnostics
    sys.stderr.write(
        "pypdf is not available. Keep the bundled 'pypdf' folder next to this script.\n"
        f"{exc}\n"
    )
    sys.exit(2)


def parse_pages(value, total):
    if not value:
        return list(range(total))
    pages = []
    for part in value.split(","):
        part = part.strip()
        if not part:
            continue
        if "-" in part:
            start, end = part.split("-", 1)
            start = int(start)
            end = int(end)
        else:
            start = end = int(part)
        for number in range(start, end + 1):
            if 1 <= number <= total:
                pages.append(number - 1)
    return sorted(set(pages))


def main():
    parser = argparse.ArgumentParser(description="Extract text from a PDF")
    parser.add_argument("pdf", help="path to the PDF file")
    parser.add_argument("--pages", help="page range, e.g. 1-3,5 (1-based)")
    args = parser.parse_args()

    try:
        reader = PdfReader(args.pdf)
        total = len(reader.pages)
        selected = parse_pages(args.pages, total)
        print(f"[PDF] {args.pdf}")
        print(f"[Pages] {total}")
        for index in selected:
            print(f"\n--- page {index + 1} ---")
            text = reader.pages[index].extract_text() or ""
            print(text.rstrip())
    except Exception as exc:
        sys.stderr.write(f"PDF extraction failed: {exc}\n")
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
