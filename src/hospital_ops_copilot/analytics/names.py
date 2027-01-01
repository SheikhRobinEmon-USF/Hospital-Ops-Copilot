"""Display formatting for the upper-case hospital names in the cost reports.

``str.title()`` turns "UPMC CHAUTAUQUA AT WCA" into "Upmc Chautauqua At Wca". This keeps
acronyms and initials upper case, keeps short connecting words lower case, and handles "Mc".
Mirrored in web/src/engine/names.ts; the parity fixtures check that the two agree.
"""

from __future__ import annotations

import re

# Acronyms that contain a vowel, so the vowel rule below would not catch them.
ACRONYMS = frozenset({
    "AHN", "AMG", "ARH", "BHC", "BHMC", "CHI", "DBA", "HCA", "IU", "JFK", "LLC", "LSU", "MUSC",
    "OSF", "OU", "PAM", "SSM", "UAB", "UBH", "UC", "UCLA", "UCSF", "UH", "UNC", "UPMC", "USA",
    "UT", "UVA", "VA", "WCA",
})
# Health-system brands written as one word in the reports.
BRANDS = {b.upper(): b for b in (
    "AdventHealth", "AllianceHealth", "AtlantiCare", "BronxCare", "CentraCare", "ContinueCare",
    "CoxHealth", "CuraHealth", "FirstHealth", "HealthBridge", "HealthONE", "HonorHealth",
    "LifeCare", "MaineHealth", "MarinHealth", "MedStar", "MemorialCare", "MetroHealth",
    "MultiCare", "OhioHealth", "ProMedica", "ThedaCare", "TidalHealth", "UCHealth",
    "UnityPoint",
)}
# Abbreviations without a vowel that are words, not acronyms.
WORD_ABBREVIATIONS = frozenset({
    "BLVD", "CNTR", "CNTY", "CTR", "CTY", "DR", "FT", "HLTH", "HSP", "HWY", "JR", "LTTL", "MR",
    "MRS", "MT", "PKWY", "RD", "SKY", "SR", "ST", "SVCS", "SYS",
})
SMALL_WORDS = frozenset({"AND", "AT", "FOR", "IN", "OF", "ON", "THE"})
_WORD = re.compile(r"[A-Za-z]+")


def _word(token: str, first: bool, after_apostrophe: bool) -> str:
    up = token.upper()
    if after_apostrophe and len(up) <= 2:
        return up.lower()
    if up in ACRONYMS:
        return up
    if up in BRANDS:
        return BRANDS[up]
    if up in WORD_ABBREVIATIONS:
        return up.capitalize()
    if not first and up in SMALL_WORDS:
        return up.lower()
    no_vowel = re.search(r"[AEIOU]", up) is None
    if len(up) == 1 or (no_vowel and ("Y" not in up or len(up) <= 3)):
        return up
    if up.startswith("MC") and len(up) > 3:
        return "Mc" + up[2:].capitalize()
    return up.capitalize()


def display_name(name: str) -> str:
    """'UPMC CHAUTAUQUA AT WCA' -> 'UPMC Chautauqua at WCA'."""
    s = " ".join(name.split())
    first = _WORD.search(s)
    start = first.start() if first else -1
    return _WORD.sub(
        lambda m: _word(m.group(0), m.start() == start, m.start() > 0 and s[m.start() - 1] == "'"),
        s,
    )
