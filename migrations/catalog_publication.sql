ALTER TABLE brands ADD COLUMN do_not_publish INTEGER NOT NULL DEFAULT 0 CHECK (do_not_publish IN (0, 1));
ALTER TABLE retailers ADD COLUMN do_not_publish INTEGER NOT NULL DEFAULT 0 CHECK (do_not_publish IN (0, 1));
ALTER TABLE strains ADD COLUMN do_not_publish INTEGER NOT NULL DEFAULT 0 CHECK (do_not_publish IN (0, 1));

CREATE TABLE catalog_publication_state (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    revision INTEGER NOT NULL DEFAULT 0
);
INSERT INTO catalog_publication_state (id) VALUES (1);

-- A consolidated retailer's old license/source key still identifies its listings.
CREATE TABLE catalog_retailer_redirects (
    source_key TEXT PRIMARY KEY COLLATE NOCASE,
    retailer_id INTEGER NOT NULL REFERENCES retailers(id) ON DELETE CASCADE
);
CREATE INDEX catalog_retailer_redirects_retailer ON catalog_retailer_redirects(retailer_id);

CREATE TRIGGER catalog_publication_brands_insert AFTER INSERT ON brands
WHEN NEW.do_not_publish = 1
BEGIN
    UPDATE catalog_publication_state SET revision = revision + 1 WHERE id = 1;
END;

CREATE TRIGGER catalog_publication_brands_delete AFTER DELETE ON brands
WHEN OLD.do_not_publish = 1
BEGIN
    UPDATE catalog_publication_state SET revision = revision + 1 WHERE id = 1;
END;

CREATE TRIGGER catalog_publication_brands_update AFTER UPDATE OF do_not_publish, canonical_name, aliases ON brands
WHEN OLD.do_not_publish = 1 OR NEW.do_not_publish = 1
BEGIN
    UPDATE catalog_publication_state SET revision = revision + 1 WHERE id = 1;
END;

CREATE TRIGGER catalog_publication_retailers_insert AFTER INSERT ON retailers
WHEN NEW.do_not_publish = 1
BEGIN
    UPDATE catalog_publication_state SET revision = revision + 1 WHERE id = 1;
END;

CREATE TRIGGER catalog_publication_retailers_delete AFTER DELETE ON retailers
WHEN OLD.do_not_publish = 1
BEGIN
    UPDATE catalog_publication_state SET revision = revision + 1 WHERE id = 1;
END;

CREATE TRIGGER catalog_publication_retailers_update AFTER UPDATE OF do_not_publish, source_key, license_id, display_name, address, aliases ON retailers
WHEN OLD.do_not_publish = 1 OR NEW.do_not_publish = 1
BEGIN
    UPDATE catalog_publication_state SET revision = revision + 1 WHERE id = 1;
END;

CREATE TRIGGER catalog_publication_strains_insert AFTER INSERT ON strains
WHEN NEW.do_not_publish = 1
BEGIN
    UPDATE catalog_publication_state SET revision = revision + 1 WHERE id = 1;
END;

CREATE TRIGGER catalog_publication_strains_delete AFTER DELETE ON strains
WHEN OLD.do_not_publish = 1
BEGIN
    UPDATE catalog_publication_state SET revision = revision + 1 WHERE id = 1;
END;

CREATE TRIGGER catalog_publication_strains_update AFTER UPDATE OF do_not_publish, canonical_name, aliases ON strains
WHEN OLD.do_not_publish = 1 OR NEW.do_not_publish = 1
BEGIN
    UPDATE catalog_publication_state SET revision = revision + 1 WHERE id = 1;
END;

CREATE TRIGGER catalog_publication_catalog_retailer_redirects_insert AFTER INSERT ON catalog_retailer_redirects
WHEN EXISTS (SELECT 1 FROM brands WHERE do_not_publish = 1)
  OR EXISTS (SELECT 1 FROM retailers WHERE do_not_publish = 1)
  OR EXISTS (SELECT 1 FROM strains WHERE do_not_publish = 1)
BEGIN
    UPDATE catalog_publication_state SET revision = revision + 1 WHERE id = 1;
END;

CREATE TRIGGER catalog_publication_catalog_retailer_redirects_update AFTER UPDATE ON catalog_retailer_redirects
WHEN EXISTS (SELECT 1 FROM brands WHERE do_not_publish = 1)
  OR EXISTS (SELECT 1 FROM retailers WHERE do_not_publish = 1)
  OR EXISTS (SELECT 1 FROM strains WHERE do_not_publish = 1)
BEGIN
    UPDATE catalog_publication_state SET revision = revision + 1 WHERE id = 1;
END;

CREATE TRIGGER catalog_publication_catalog_retailer_redirects_delete AFTER DELETE ON catalog_retailer_redirects
WHEN EXISTS (SELECT 1 FROM brands WHERE do_not_publish = 1)
  OR EXISTS (SELECT 1 FROM retailers WHERE do_not_publish = 1)
  OR EXISTS (SELECT 1 FROM strains WHERE do_not_publish = 1)
BEGIN
    UPDATE catalog_publication_state SET revision = revision + 1 WHERE id = 1;
END;

CREATE TRIGGER catalog_publication_entity_aliases_insert AFTER INSERT ON entity_aliases
WHEN EXISTS (SELECT 1 FROM brands WHERE do_not_publish = 1)
  OR EXISTS (SELECT 1 FROM retailers WHERE do_not_publish = 1)
  OR EXISTS (SELECT 1 FROM strains WHERE do_not_publish = 1)
BEGIN
    UPDATE catalog_publication_state SET revision = revision + 1 WHERE id = 1;
END;

CREATE TRIGGER catalog_publication_entity_aliases_update AFTER UPDATE ON entity_aliases
WHEN EXISTS (SELECT 1 FROM brands WHERE do_not_publish = 1)
  OR EXISTS (SELECT 1 FROM retailers WHERE do_not_publish = 1)
  OR EXISTS (SELECT 1 FROM strains WHERE do_not_publish = 1)
BEGIN
    UPDATE catalog_publication_state SET revision = revision + 1 WHERE id = 1;
END;

CREATE TRIGGER catalog_publication_entity_aliases_delete AFTER DELETE ON entity_aliases
WHEN EXISTS (SELECT 1 FROM brands WHERE do_not_publish = 1)
  OR EXISTS (SELECT 1 FROM retailers WHERE do_not_publish = 1)
  OR EXISTS (SELECT 1 FROM strains WHERE do_not_publish = 1)
BEGIN
    UPDATE catalog_publication_state SET revision = revision + 1 WHERE id = 1;
END;

CREATE TRIGGER catalog_publication_products_insert AFTER INSERT ON products
WHEN EXISTS (SELECT 1 FROM brands WHERE do_not_publish = 1)
  OR EXISTS (SELECT 1 FROM retailers WHERE do_not_publish = 1)
  OR EXISTS (SELECT 1 FROM strains WHERE do_not_publish = 1)
BEGIN
    UPDATE catalog_publication_state SET revision = revision + 1 WHERE id = 1;
END;

CREATE TRIGGER catalog_publication_products_update AFTER UPDATE OF brand_id, retailer_id, canonical_strain_id, source_key ON products
WHEN EXISTS (SELECT 1 FROM brands WHERE do_not_publish = 1)
  OR EXISTS (SELECT 1 FROM retailers WHERE do_not_publish = 1)
  OR EXISTS (SELECT 1 FROM strains WHERE do_not_publish = 1)
BEGIN
    UPDATE catalog_publication_state SET revision = revision + 1 WHERE id = 1;
END;

CREATE TRIGGER catalog_publication_products_delete AFTER DELETE ON products
WHEN EXISTS (SELECT 1 FROM brands WHERE do_not_publish = 1)
  OR EXISTS (SELECT 1 FROM retailers WHERE do_not_publish = 1)
  OR EXISTS (SELECT 1 FROM strains WHERE do_not_publish = 1)
BEGIN
    UPDATE catalog_publication_state SET revision = revision + 1 WHERE id = 1;
END;
