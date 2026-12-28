#!/usr/bin/env python3
"""Build the common and profanity dictionaries from PoliMorf and a 50k list."""

import argparse
import csv
import re
import unicodedata
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
WORD_PATTERN = re.compile(r"^[a-ząćęłńóśźż]{2,}$")
DEFAULT_POLIMORF = ROOT / "data" / "raw" / "PoliMorf-0.6.7.tab"
DEFAULT_POPULAR = ROOT / "data" / "raw" / "pl_50k.txt"
DEFAULT_PROFANITY = ROOT / "data" / "raw" / "wulgaryzmy.txt"
DEFAULT_NAMES = ROOT / "data" / "raw" / "first-names.txt"
DEFAULT_DENY = ROOT / "data" / "raw" / "deny.txt"
NAME_ALLOWLIST = {
    "róża",
    "jagoda",
    "kalina",
    "malina",
    "nadzieja",
    "wiara",
    "miłość",
    "sława",
    "wiktoria",
    "lila",
    "maja",
    "pola",
}
EXTRA_NAME_BLOCKLIST = {"abdul"}


def read_text_lines(path: Path) -> list[str]:
    return path.read_text(encoding="utf-8-sig").splitlines()


def normalize_word(word: str) -> str:
    return unicodedata.normalize("NFC", word.strip()).lower()


def normalize_upper(word: str) -> str:
    return normalize_word(word).upper()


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


def read_polimorf(
    path: Path,
) -> tuple[set[str], set[str], set[str], dict[str, set[str]]]:
    words: set[str] = set()
    names: set[str] = set()
    pospolite_allow_forms: set[str] = set()
    forms_by_lemma: dict[str, set[str]] = {}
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
            if not WORD_PATTERN.fullmatch(forma):
                continue
            if kategoria == "imię":
                names.add(normalize_upper(forma))
            if (
                kategoria == "pospolita"
                and normalize_word(lemat) in NAME_ALLOWLIST
            ):
                pospolite_allow_forms.add(normalize_upper(forma))
            if tag.startswith("interj") or tag.startswith("brev"):
                continue
            if tag.startswith("subst"):
                if kategoria != "pospolita":
                    continue
            elif kategoria not in ("", "pospolita"):
                continue

            words.add(normalize_upper(forma))
            forms_by_lemma.setdefault(normalize_upper(lemat), set()).add(
                normalize_upper(forma)
            )
    return words, names, pospolite_allow_forms, forms_by_lemma


def write_word_list(path: Path, words: set[str]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(
        ("\n".join(sorted(words)) + "\n") if words else "",
        encoding="utf-8",
    )


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Build common and profanity Polish dictionaries."
    )
    parser.add_argument("--polimorf", type=Path, default=DEFAULT_POLIMORF)
    parser.add_argument("--popular", type=Path, default=DEFAULT_POPULAR)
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
        help="Profanity blocklist (default: data/raw/wulgaryzmy.txt when it exists)",
    )
    parser.add_argument(
        "--blocklist-names",
        nargs="?",
        const=str(DEFAULT_NAMES),
        type=Path,
        help="Foreign-name blocklist (default: data/raw/first-names.txt when it exists)",
    )
    parser.add_argument(
        "--common-output",
        type=Path,
        default=ROOT / "public" / "dictionary-common.txt",
    )
    parser.add_argument(
        "--profanity-output",
        type=Path,
        default=ROOT / "public" / "dictionary-profanity.txt",
    )
    return parser.parse_args()


def main() -> None:
    args = parse_args()

    if not args.polimorf.exists():
        raise FileNotFoundError(f"Missing PoliMorf file: {args.polimorf}")
    if not args.popular.exists():
        raise FileNotFoundError(f"Missing popular-word file: {args.popular}")

    (
        polimorf_words,
        polimorf_names,
        pospolite_allow_forms,
        forms_by_lemma,
    ) = read_polimorf(args.polimorf)
    popular_words = read_word_set(args.popular)
    intersection = polimorf_words & popular_words

    denylist = set()
    denylist_path = args.denylist
    if denylist_path is None and DEFAULT_DENY.exists():
        denylist_path = DEFAULT_DENY
    if denylist_path is not None and denylist_path.exists():
        denylist = read_word_set(denylist_path, comments=True)

    if args.blocklist_profanity is not None:
        profanity_path = args.blocklist_profanity
    elif DEFAULT_PROFANITY.exists():
        profanity_path = DEFAULT_PROFANITY
    else:
        profanity_path = None

    profanity = set()
    if profanity_path is not None:
        if profanity_path.exists():
            profanity_words = read_word_set(profanity_path)
            profanity_forms = set(profanity_words)
            for lemma in profanity_words:
                profanity_forms.update(forms_by_lemma.get(lemma, set()))
            profanity = intersection & profanity_forms

    name_allow_forms = {
        normalize_upper(word)
        for word in NAME_ALLOWLIST
    } | pospolite_allow_forms

    names_path = args.blocklist_names
    if names_path is None and DEFAULT_NAMES.exists():
        names_path = DEFAULT_NAMES
    external_names = (
        read_word_set(names_path)
        if names_path is not None and names_path.exists()
        else set()
    )
    removed_names = intersection & (
        (polimorf_names | external_names | {
            normalize_upper(word)
            for word in EXTRA_NAME_BLOCKLIST
        }) - name_allow_forms
    )

    profanity -= denylist
    common = intersection - profanity - denylist - removed_names

    write_word_list(args.common_output, common)
    write_word_list(args.profanity_output, profanity)

    print(f"common={len(common)}")
    print(f"profanity={len(profanity)}")
    print("removed-names=" + ",".join(sorted(removed_names)[:30]))


if __name__ == "__main__":
    main()
