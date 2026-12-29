#!/usr/bin/env python3
"""Build the common, extended, and profanity dictionaries."""

import argparse
import csv
import re
import unicodedata
from collections.abc import Iterator
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
# ASCII ranges omit q, v, and x from the Polish alphabet.
WORD_PATTERN = re.compile(r"^[a-pr-uwyząćęłńóśźż]{2,15}$")
MIN_FREQUENCY = 3
DEFAULT_POLIMORF = ROOT / "data" / "raw" / "PoliMorf-0.6.7.tab"
DEFAULT_POPULAR = ROOT / "data" / "raw" / "pl_50k.txt"
DEFAULT_FULL = ROOT / "data" / "raw" / "pl_full.txt"
DEFAULT_PROFANITY = ROOT / "data" / "raw" / "wulgaryzmy.txt"
DEFAULT_DENY = ROOT / "data" / "raw" / "deny.txt"
# Warszawa has a common-noun PoliMorf row despite being a place name.
EXPLICIT_PROPER_NAME_BLOCKLIST = {"FACEBOOK", "KRAKÓW", "WARSZAWA", "WISŁA"}


def read_text_lines(path: Path) -> list[str]:
    return path.read_text(encoding="utf-8-sig").splitlines()


def normalize_word(word: str) -> str:
    return unicodedata.normalize("NFC", word.strip()).lower()


def normalize_upper(word: str) -> str:
    return normalize_word(word).upper()


def is_polish_word(word: str) -> bool:
    return WORD_PATTERN.fullmatch(word) is not None


def read_word_set(path: Path, *, comments: bool = False) -> set[str]:
    words: set[str] = set()
    for line in read_text_lines(path):
        stripped = line.strip()
        if not stripped or (comments and stripped.startswith("#")):
            continue
        first_field = stripped.split(None, 1)[0]
        normalized = normalize_upper(first_field)
        if normalized:
            words.add(normalized)
    return words


def read_frequency_words(path: Path, minimum_frequency: int) -> set[str]:
    words: set[str] = set()
    with path.open("r", encoding="utf-8-sig") as source:
        for line_number, line in enumerate(source, start=1):
            fields = line.split()
            if len(fields) < 2:
                raise ValueError(f"Invalid frequency entry at {path}:{line_number}")
            try:
                frequency = int(fields[1])
            except ValueError as error:
                raise ValueError(
                    f"Invalid frequency at {path}:{line_number}: {fields[1]!r}"
                ) from error

            form = unicodedata.normalize("NFC", fields[0])
            if not form.islower() or not is_polish_word(form):
                continue
            if frequency >= minimum_frequency:
                words.add(normalize_upper(form))
    return words


def iter_polimorf(path: Path) -> Iterator[tuple[str, str]]:
    with path.open("r", encoding="utf-8-sig", newline="") as source:
        reader = csv.reader(source, delimiter="\t")
        for row in reader:
            if len(row) < 4:
                continue

            forma, lemat, tag, kategoria = (value.strip() for value in row[:4])
            forma = unicodedata.normalize("NFC", forma)
            lemat = unicodedata.normalize("NFC", lemat)
            if not forma.islower() or not lemat.islower():
                continue
            if not is_polish_word(forma) or not is_polish_word(lemat):
                continue
            if tag.startswith(("interj", "brev")):
                continue
            if tag.startswith("subst"):
                if kategoria != "pospolita":
                    continue
            elif kategoria not in ("", "pospolita"):
                continue

            yield normalize_upper(forma), normalize_upper(lemat)


def write_word_list(
    path: Path,
    words: set[str],
    *,
    sort_by_utf8: bool = False,
) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    key = (lambda word: word.encode("utf-8")) if sort_by_utf8 else None
    with path.open("w", encoding="utf-8", newline="\n") as output:
        output.write("\n".join(sorted(words, key=key)) + ("\n" if words else ""))


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Build common, extended, and profanity Polish dictionaries."
    )
    parser.add_argument("--polimorf", type=Path, default=DEFAULT_POLIMORF)
    parser.add_argument("--popular", type=Path, default=DEFAULT_POPULAR)
    parser.add_argument("--full", type=Path, default=DEFAULT_FULL)
    parser.add_argument(
        "--denylist",
        nargs="?",
        const=str(DEFAULT_DENY),
        type=Path,
        help="Manual denylist (default: data/raw/deny.txt when it exists)",
    )
    parser.add_argument(
        "--blocklist-profanity",
        nargs="?",
        const=str(DEFAULT_PROFANITY),
        type=Path,
        help="Profanity list (default: data/raw/wulgaryzmy.txt when it exists)",
    )
    parser.add_argument(
        "--common-output",
        type=Path,
        default=ROOT / "public" / "dictionary-common.txt",
    )
    parser.add_argument(
        "--extended-output",
        type=Path,
        default=ROOT / "public" / "dictionary-extended.txt",
    )
    parser.add_argument(
        "--profanity-output",
        type=Path,
        default=ROOT / "public" / "dictionary-profanity.txt",
    )
    return parser.parse_args()


def main() -> None:
    args = parse_args()
    for path, label in (
        (args.polimorf, "PoliMorf"),
        (args.popular, "popular-word"),
        (args.full, "full-frequency"),
    ):
        if not path.exists():
            raise FileNotFoundError(f"Missing {label} file: {path}")

    popular_words = read_word_set(args.popular)
    full_words = read_frequency_words(args.full, MIN_FREQUENCY)

    denylist_path = args.denylist
    if denylist_path is None and DEFAULT_DENY.exists():
        denylist_path = DEFAULT_DENY
    if denylist_path is None or not denylist_path.exists():
        raise FileNotFoundError(f"Missing denylist file: {denylist_path or DEFAULT_DENY}")
    denylist = read_word_set(denylist_path, comments=True)

    profanity_path = args.blocklist_profanity or DEFAULT_PROFANITY
    if not profanity_path.exists():
        raise FileNotFoundError(f"Missing profanity file: {profanity_path}")
    profanity_words = read_word_set(profanity_path)
    profanity_words = {
        word for word in profanity_words if is_polish_word(word.lower())
    }

    common_forms: set[str] = set()
    common_lemmas: set[str] = set()
    extended_lemmas: set[str] = set()
    profanity_lemmas: set[str] = set()
    proper_name_forms: set[str] = set()
    for form, lemma in iter_polimorf(args.polimorf):
        if (
            form in EXPLICIT_PROPER_NAME_BLOCKLIST
            or lemma in EXPLICIT_PROPER_NAME_BLOCKLIST
        ):
            proper_name_forms.add(form)
        if form in popular_words:
            common_forms.add(form)
        if lemma in popular_words:
            common_lemmas.add(lemma)
        if form in full_words:
            extended_lemmas.add(lemma)
        if form in profanity_words or lemma in profanity_words:
            profanity_lemmas.add(lemma)

    common_lemmas -= EXPLICIT_PROPER_NAME_BLOCKLIST
    extended_lemmas -= EXPLICIT_PROPER_NAME_BLOCKLIST
    common_forms -= proper_name_forms
    common = common_forms.copy()
    extended: set[str] = set()
    profanity = profanity_words.copy()
    for form, lemma in iter_polimorf(args.polimorf):
        if lemma in common_lemmas:
            common.add(form)
        if lemma in extended_lemmas and (len(form) > 3 or form in full_words):
            extended.add(form)
        if lemma in profanity_lemmas:
            profanity.add(form)

    profanity -= denylist
    excluded = denylist | profanity | EXPLICIT_PROPER_NAME_BLOCKLIST | proper_name_forms
    common -= excluded
    extended -= excluded
    extended = {form for form in extended if len(form) != 2 or form in common}
    extended.update(common)

    write_word_list(args.common_output, common)
    write_word_list(args.extended_output, extended, sort_by_utf8=True)
    write_word_list(args.profanity_output, profanity)

    print(f"minimum-frequency={MIN_FREQUENCY}")
    print(f"common={len(common)}")
    print(f"extended={len(extended)}")
    print(f"profanity={len(profanity)}")


if __name__ == "__main__":
    main()
