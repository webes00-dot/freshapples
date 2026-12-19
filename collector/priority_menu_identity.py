"""Normalize identities written into priority retailers' public menu titles."""
import re

UNANIMOUS = "MICRO-L24-000422-01-AUR"
SPARK = "DIS-L25-000004-01-AUR"
HWS = "MICRO-L24-000018-02-AUR"

# The missing backend manufacturer field can be recovered only from a named
# brand in the title. Generic Flower and Distillate rows stay unresolved.
UNANIMOUS_PATTERNS = (
    (r"\d+(?:\.\d+)? grams? of (Purple Prince|Unbound) Flower\s*-\s*(.+)", None),
    (r"and Shine .+?\s+-\s+(.+)", "&Shine"),
    (r"A North Park Cannabis CART\s*-\s*(.+)", "Northpark Cannabis"),
    (r"A Grasslandz CART\s*-\s*(.+)", "Grasslandz"),
    (r"An Oma Disposable Vape Pen\s*-\s*(.+)", "Laketown Farms"),
    (r"Dizgo .+?\s*-\s*(.+)", "Dizgo Collective"),
)
HWS_PATTERNS = (
    (r"(.+?) by H\.O\.B\.O\.T\.E\.\s+3\.5g", "H.O.B.O.T.E."),
    (r"(.+?) by Aquapotic\s+(?:3\.5|7)g", "Aquapotic"),
    (r"(.+?) (?:\.[0-9]+|[0-9]+(?:\.[0-9]+)?)g Pre[- ]Roll Aquapotic", "Aquapotic"),
    (r"(.+?) FLOR\s+3\.5g", "FLÖR"),
)

SPARK_BRANDS = {
    "Campfire Cannabis": "Campfire Cannabis", "Northern Cultivators": "Northern Cultivators",
    "Minny Grown": "Minny Grown", "North Park": "Northpark Cannabis",
    "Dizgo": "Dizgo Collective", "Erba": "ERBA",
}
ALIASES = {
    "grand daddy purple": "Granddaddy Purple", "acapolco gold": "Acapulco Gold",
    "cheddar cheeze": "Cheddar Cheese",
}


def identity(license_id, title):
    title = str(title or "").strip()
    if license_id == UNANIMOUS:
        for pattern, brand in UNANIMOUS_PATTERNS:
            match = re.fullmatch(pattern, title, re.I)
            if match:
                if brand is None:
                    brand = {"purple prince": "Purple Prince", "unbound": "Unbound"}[match[1].casefold()]
                name = re.sub(r",\s*\d+(?:\.\d+)?\s*grams?$", "", match.groups()[-1], flags=re.I)
                break
        else:
            return None
    elif license_id == HWS:
        for pattern, brand in HWS_PATTERNS:
            if match := re.fullmatch(pattern, title, re.I):
                name = match[1]
                break
        else:
            return None
    elif license_id == SPARK:
        for prefix, brand in SPARK_BRANDS.items():
            if title.casefold().startswith(prefix.casefold() + " "):
                name = title[len(prefix):].strip()
                break
        else:
            return None
        name = re.sub(r"\s*\((?:indica|sativa|hybrid)\)", "", name, flags=re.I)
        name = re.sub(r"\s+(?:\(\s*)?\d+(?:\.\d+)?\s*g(?:rams?)?\)?$", "", name, flags=re.I)
        name = re.sub(r"\s+(?:(?:live rosin)(?: disposable)?|(?:minnies )?pre[- ]?rolls?\s*x\d+|vape pen)\s*$", "", name, flags=re.I)
        name = re.sub(r"\s+\d+(?:\.\d+)?\s*g\s+cart$", "", name, flags=re.I)
    else:
        return None
    name = name.strip()
    if not re.fullmatch(r"[\w][\w '&.\-]{1,68}", name) or not re.search(r"[a-z]", name, re.I):
        return None
    return ALIASES.get(name.casefold(), name), brand


def enrich(offer):
    match = identity(offer.get("store_id"), offer.get("product_name"))
    if match:
        strain, brand = match
        return {**offer, "strain": strain, "brand": brand}
    return offer
