"""Matching form of Persian text. Stored text is kept as typed; only this form is compared."""
import re
import unicodedata

_MAP = str.maketrans({"ي": "ی", "ى": "ی", "ك": "ک", "أ": "ا", "إ": "ا", "ة": "ه", "ۀ": "ه", "ؤ": "و"}
                     | {c: str(i) for i, c in enumerate("۰۱۲۳۴۵۶۷۸۹")} | {c: str(i) for i, c in enumerate("٠١٢٣٤٥٦٧٨٩")})


def match_key(text: str) -> str:
    text = unicodedata.normalize("NFKC", text).translate(_MAP)
    # Drop diacritics, tatweel, ZWNJ and every space: «فلاش‌تانک» and «فلاش تانک» are one name.
    return re.sub(r"[\u064B-\u065F\u0670\u0640\u200B-\u200F\s]", "", text).casefold()


def like(text: str) -> str:
    return "%" + re.sub(r"([\\%_])", r"\\\1", match_key(text)) + "%"
