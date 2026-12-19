"""Index the public Eagan product sitemap and read public offer JSON-LD."""
from concurrent.futures import ThreadPoolExecutor
import json
import re
from urllib.parse import parse_qs, urlsplit
from xml.etree import ElementTree

from package_weights import MASS, label_grams, plausible_price

LICENSE = "MICRO-L25-001203-01-AUR"
STORE = "green-duck-eagan"
ORIGIN = "https://shop.greenduckgo.com"
SITEMAP = ORIGIN + "/products.xml"
CATEGORIES = {"flower":"Flower","preroll":"Preroll","pre roll":"Preroll","pre rolls":"Preroll",
              "vape":"Vape","vapes":"Vape","cartridge":"Vape","concentrates":"Concentrates",
              "concentrate":"Concentrates"}


def store_product(url):
    u = urlsplit(url)
    return (u.scheme == "https" and u.netloc == "shop.greenduckgo.com"
            and re.fullmatch(r"/products/[\w-]+/?", u.path)
            and parse_qs(u.query) == {"store":[STORE]})


def product_urls(xml):
    return sorted({node.text.strip() for node in ElementTree.fromstring(xml).iter()
                   if node.tag.rsplit("}",1)[-1] == "loc" and node.text and store_product(node.text.strip())})


def title_identity(name):
    # Mosaic displays either a named first field or an explicit -IX strain field.
    first, *fields = [part.strip() for part in re.split(r"\s+\|\s+|\s+i\s+", name, flags=re.I)]
    if len(fields) >= 2 and re.search(r"-\s*ix\b", first, re.I):
        return fields[1]
    if not fields:
        return ""
    first = re.sub(r"\s+(?:(?:infused\s+|alpha\s+)?pre[- ]roll|packaged flower|live resin cart)$",
                   "", first, flags=re.I)
    key = first.casefold()
    if key in {"mendo breathe", "og kush"}:
        return {"mendo breathe": "Mendo Breath", "og kush": "OG Kush"}[key]
    return first if re.fullmatch(r"[\w][\w '&.-]{1,68}", first) else ""


def extract(html, url, products):
    if not store_product(url):
        return []
    output=[]
    for product in products(html):
        label = re.sub(r"[^a-z0-9]+", " ", str(product.get("category") or "").casefold()).strip()
        category = CATEGORIES.get(label)
        if not category and re.fullmatch(r"pre rolls? 0 35g|pre rolls? 1g", label):
            category = "Preroll"
        name = str(product.get("name") or "").strip()
        if not category or not name:
            continue
        brand = product.get("brand")
        brand = brand.get("name") if isinstance(brand,dict) else brand
        brand = str(brand or "").strip()
        if not brand and re.search(r"\|\s*Flr\s*\|",name,re.I):
            brand = "FLÖR"
        weights = {g for m in re.finditer(MASS,name,re.I) if (g:=label_grams(m[0])) is not None}
        if len(weights)!=1:
            continue
        grams=next(iter(weights))
        # A nominal per-piece weight is ambiguous in a multipack title.
        if category=="Preroll" and re.search(r"\b(?:[2-9]|\d{2,})\s*[- ]?\s*(?:ct|count|pk|pack)\b",name,re.I):
            continue
        offers = product.get("offers")
        for offer in offers if isinstance(offers,list) else [offers]:
            if not isinstance(offer,dict) or offer.get("@type")!="Offer" or not store_product(str(offer.get("url") or "")):
                continue
            if offer["url"]!=url or offer.get("priceCurrency")!="USD" or not str(offer.get("availability","")).endswith("/InStock"):
                continue
            try:
                amount=float(offer["price"])
            except (KeyError,ValueError,TypeError):
                continue
            sku=str(offer.get("sku") or product.get("sku") or "")
            if not sku or not plausible_price(category,grams,amount):
                continue
            strain=title_identity(name)
            output.append(dict(url=url, source_id="mosaic:"+STORE+":"+sku, product_name=name,
                               brand=brand, observed_brand=brand, strain=strain, category=category,
                               package_g=grams, price=amount, source_method="mosaic_sitemap_jsonld",
                               weight_status="title_explicit", stock_status="listed",
                               raw_source={"title":name,"weight_label":f"{grams:g}g","variant_id":sku,
                                           "source_category":label,"observed_price":amount}))
    return output


def scan(status, fetch, products):
    report = dict(status, extraction="mosaic_sitemap_jsonld", connection="failed")
    index = fetch(SITEMAP)
    if not index.get("ok") or index.get("url")!=SITEMAP:
        return [dict(report,http_status=index.get("status"),error="product sitemap unavailable")], []
    try:
        urls=product_urls(index["html"])
    except ElementTree.ParseError:
        return [dict(report,error="invalid product sitemap")], []
    if not 0<len(urls)<=350:
        return [dict(report,error="empty or oversized Eagan sitemap")], []
    def read(url):
        page=fetch(url)
        if page.get("url")==url and page.get("ok"):
            return True,extract(page["html"],url,products)
        return page.get("status") in (404,410), []
    with ThreadPoolExecutor(max_workers=3) as pool:
        pages=list(pool.map(read,urls))
    count=sum(ok for ok,_ in pages)
    if count!=len(urls):
        return [dict(report, pages_read=count, pages_expected=len(urls),error="incomplete sitemap scan")], []
    rows=[offer for _,items in pages for offer in items]
    return [dict(report,connection="reachable",http_status=200,count=len(rows),pages_read=count)], rows
