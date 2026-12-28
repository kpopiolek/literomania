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


def normalize_word(word: str) -> str:
    normalized = word.strip().upper()
    if not MIN_WORD_LENGTH <= len(normalized) <= MAX_WORD_LENGTH:
        return ""
    if any(
        len(character.upper()) != 1 or character.upper() not in ALPHABET
        for character in normalized
    ):
        return ""
    return normalized


def build_words(input_path: Path) -> list[str]:
    words: set[str] = set()
    for line in input_path.read_text(encoding="utf-8-sig").splitlines():
        normalized = normalize_word(line)
        if normalized:
            words.add(normalized)

    return sorted(words)


def read_word_list(input_path: Path) -> set[str]:
    return set(build_words(input_path))


def read_frequency_set(input_path: Path, threshold: int) -> set[str]:
    frequencies: set[str] = set()
    for line in input_path.read_text(encoding="utf-8-sig").splitlines():
        line = line.strip()
        if not line:
            continue

        parts = line.replace(",", " ").replace(";", " ").split()
        normalized = normalize_word(parts[0]) if parts else ""
        if not normalized:
            continue

        if len(parts) == 1:
            frequencies.add(normalized)
            continue

        try:
            count = int(parts[-1])
        except ValueError:
            frequencies.add(normalized)
            continue

        if count >= threshold:
            frequencies.add(normalized)

    return frequencies


def write_word_list(output_path: Path, words: set[str]) -> bytes:
    output = ("\n".join(sorted(words)) + "\n") if words else ""
    output_bytes = output.encode("utf-8")
    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_bytes(output_bytes)
    return output_bytes


def main() -> None:
    parser = argparse.ArgumentParser(description="Build casual and full offline Polish dictionaries.")
    parser.add_argument("--input", required=True, type=Path, help="Local UTF-8 text file, one word per line.")
    parser.add_argument(
        "--output",
        type=Path,
        help="Legacy combined-output path (backward-compatible option).",
    )
    parser.add_argument("--freq", type=Path, help="Popular words or word-frequency file.")
    parser.add_argument("--allowlist", type=Path, help="Words that must be included in common.")
    parser.add_argument("--denylist", type=Path, help="Words that must be excluded.")
    parser.add_argument(
        "--threshold",
        type=int,
        default=1,
        help="Minimum frequency for a word to enter common (default: 1).",
    )
    parser.add_argument(
        "--common-output",
        type=Path,
        default=ROOT / "public" / "dictionary-common.txt",
        help="Common dictionary output (default: public/dictionary-common.txt).",
    )
    parser.add_argument(
        "--extended-output",
        type=Path,
        default=ROOT / "public" / "dictionary-extended.txt",
        help="Extended dictionary output (default: public/dictionary-extended.txt).",
    )
    parser.add_argument("--manifest", type=Path, help="Optional JSON manifest output path.")
    args = parser.parse_args()

    valid_words = set(build_words(args.input))
    denylist = read_word_list(args.denylist) if args.denylist else set()
    allowlist = read_word_list(args.allowlist) if args.allowlist else set()
    frequencies = read_frequency_set(args.freq, args.threshold) if args.freq else set()

    allowed_valid_words = valid_words - denylist
    common = (allowed_valid_words & (allowlist | frequencies)) - denylist
    common = common | (allowlist & allowed_valid_words)
    extended = allowed_valid_words - common

    write_word_list(args.common_output, common)
    write_word_list(args.extended_output, extended)

    combined = common | extended
    if args.output:
        write_word_list(args.output, combined)

    if args.manifest:
        combined_output = (
            ("\n".join(sorted(combined)) + "\n").encode("utf-8")
            if combined
            else b""
        )
        manifest = {
            "entries": len(combined),
            "sha256": hashlib.sha256(combined_output).hexdigest(),
            "commonEntries": len(common),
            "extendedEntries": len(extended),
        }
        args.manifest.parent.mkdir(parents=True, exist_ok=True)
        args.manifest.write_text(
            json.dumps(manifest, ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8",
        )


if __name__ == "__main__":
    main()
