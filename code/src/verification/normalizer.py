
import unicodedata


def normalize_text(value):
    """
    Normalize text before comparing document fields.

    Steps:
    1. Handle missing values.
    2. Apply Unicode NFKC normalization.
    3. Remove extra spaces.
    4. Ignore letter casing.
    """

    if value is None:
        return ""

    value = unicodedata.normalize("NFKC", str(value))
    value = " ".join(value.split())
    value = value.casefold()

    return value


def values_match(value1, value2):
    """
    Compare two text values after normalization.
    """

    return normalize_text(value1) == normalize_text(value2)
