#!/usr/bin/env python3
"""Build a normalized Polish word list from a local UTF-8 source file.

Obtain or export a local word list (for example from SJP.pl) before running this
script, and check the source's terms before redistributing its contents.
"""

import argparse
import hashlib
import json
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
ALPHABET = set("ABCDEFGHIJKLMNOPQRSTUVWXYZĄĆĘŁŃÓŚŹŻ")
MIN_WORD_LENGTH = 2
MAX_WORD_LENGTH = 15


def build_words(input_path: Path) -> list[str]:
    words: set[str] = set()
    for line in input_path.read_text(encoding="utf-8-sig").splitlines():
        word = line.strip()
        if not word:
            continue

        normalized = word.upper()
        if not MIN_WORD_LENGTH <= len(normalized) <= MAX_WORD_LENGTH:
            continue
        if any(
            len(character.upper()) != 1 or character.upper() not in ALPHABET
            for character in word
        ):
            continue
        words.add(normalized)

    return sorted(words)


def main() -> None:
    parser = argparse.ArgumentParser(description="Build public/dictionary.txt from a local word list.")
    parser.add_argument("--input", required=True, type=Path, help="Local UTF-8 text file, one word per line.")
    parser.add_argument(
        "--output",
        type=Path,
        default=ROOT / "public" / "dictionary.txt",
        help="Output word list (default: public/dictionary.txt).",
    )
    parser.add_argument("--manifest", type=Path, help="Optional JSON manifest output path.")
    args = parser.parse_args()

    words = build_words(args.input)
    output = ("\n".join(words) + "\n") if words else ""
    output_bytes = output.encode("utf-8")
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_bytes(output_bytes)

    if args.manifest:
        manifest = {
            "entries": len(words),
            "sha256": hashlib.sha256(output_bytes).hexdigest(),
        }
        args.manifest.parent.mkdir(parents=True, exist_ok=True)
        args.manifest.write_text(
            json.dumps(manifest, ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8",
        )


if __name__ == "__main__":
    main()
