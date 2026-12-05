"""Parse explicit package labels without guessing grams from price or count."""
import json
import math
import re
from pathlib import Path

POLICY = json.loads((Path(__file__).resolve().parents[1] / "config/offer-quality.json").read_text())
NUMBER = r"(?:\d+(?:\.\d+)?|\.\d+)"
QUANTITY = rf"(?:{NUMBER}\s*/\s*{NUMBER}|{NUMBER})"
MASS = rf"({QUANTITY})\s*(grams?|gms?|g|ounces?|oz)\b"
FRACTIONS = str.maketrans({"¼":"1/4","½":"1/2","¾":"3/4","⅛":"1/8","⅜":"3/8","⅝":"5/8","⅞":"7/8","⁄":"/"})
UNITS = re.compile(rf"^\s*{MASS}\.?\s*$", re.I)
PRICED_SIZE = re.compile(rf"/\s*({MASS})\.?(?![\w/])", re.I)

def in_grams(amount, unit):
    parts = amount.split("/")
    try:
        value = float(parts[0]) / (float(parts[1]) if len(parts) == 2 else 1)
    except (ValueError, ZeroDivisionError):
        return None
    if unit.lower().startswith(("oz","ounce")):
        value = POLICY["nominalOunces"].get(f"{value:g}", value * 28.349523125)
    return round(value, 5) if math.isfinite(value) and 0 < value <= POLICY["maxPackageGrams"] else None

def label_grams(label):
    match = UNITS.fullmatch(str(label or "").translate(FRACTIONS))
    return in_grams(*match.groups()) if match else None

def priced_weight(suffix):
    """Read only a size immediately paired with the selected displayed price."""
    match = PRICED_SIZE.match(suffix.strip().translate(FRACTIONS))
    if not match:
        return None, None
    label = match.group(1)
    return label_grams(label), label

def plausible_price(category, grams, price):
    key = re.sub(r"[^a-z]", "", str(category or "").lower())
    key = {"prerolls":"preroll","infusedpreroll":"preroll","infusedprerolls":"preroll",
           "concentrates":"concentrate","vapes":"vape"}.get(key,key)
    limit = POLICY["maxPricePerGram"].get(key)
    return bool(grams and price > 0 and (limit is None or price / grams <= limit))
