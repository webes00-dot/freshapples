CREATE TABLE IF NOT EXISTS catalog_entity_deletions (
    entity_type TEXT NOT NULL,
    entity_key TEXT NOT NULL COLLATE NOCASE,
    aliases TEXT,
    PRIMARY KEY (entity_type, entity_key)
);

CREATE TABLE IF NOT EXISTS catalog_entity_renames (
    entity_type TEXT NOT NULL,
    old_name TEXT NOT NULL COLLATE NOCASE,
    record_id INTEGER NOT NULL,
    PRIMARY KEY (entity_type, old_name)
);

WITH updates AS (
    SELECT id, substr(entity_type, 1, length(entity_type) - 1) AS entity_type,
           CAST(entity_key AS INTEGER) AS record_id,
           json_extract(before_json, '$.canonical_name') AS old_name,
           json_extract(after_json, '$.canonical_name') AS new_name
    FROM admin_audit_log
    WHERE action = 'update' AND entity_type IN ('strains', 'brands')
          AND json_valid(before_json) AND json_valid(after_json)
)
INSERT OR IGNORE INTO catalog_entity_renames (entity_type, old_name, record_id)
SELECT entity_type, old_name, record_id FROM updates
WHERE record_id > 0 AND old_name <> new_name COLLATE NOCASE ORDER BY id DESC;

-- Preserve decisions already made in Admin before the deletion triggers existed.
WITH deleted AS (
    SELECT entity_type,
           CASE WHEN json_valid(before_json) THEN json_extract(before_json, '$.source') END AS source
    FROM admin_audit_log
    WHERE action IN ('delete', 'merge_delete') AND entity_type IN ('strains', 'brands', 'retailers')
), identities AS (
    SELECT substr(entity_type, 1, length(entity_type) - 1) AS entity_type,
           CASE WHEN entity_type = 'retailers'
                THEN coalesce(nullif(json_extract(source, '$.license_id'), ''), json_extract(source, '$.source_key'))
                ELSE json_extract(source, '$.canonical_name') END AS entity_key,
           json_extract(source, '$.aliases') AS aliases
    FROM deleted
)
INSERT OR IGNORE INTO catalog_entity_deletions
SELECT entity_type, entity_key, aliases FROM identities WHERE nullif(trim(entity_key), '') IS NOT NULL;

DROP TRIGGER IF EXISTS catalog_publication_strains_insert;
CREATE TRIGGER catalog_publication_strains_insert AFTER INSERT ON strains
BEGIN
    UPDATE catalog_publication_state SET revision = revision + 1 WHERE id = 1;
END;

DROP TRIGGER IF EXISTS catalog_publication_strains_update;
CREATE TRIGGER catalog_publication_strains_update AFTER UPDATE ON strains
BEGIN
    INSERT OR REPLACE INTO catalog_entity_renames
    SELECT 'strain', OLD.canonical_name, NEW.id WHERE OLD.canonical_name <> NEW.canonical_name COLLATE NOCASE;
    UPDATE catalog_publication_state SET revision = revision + 1 WHERE id = 1;
END;

DROP TRIGGER IF EXISTS catalog_publication_strains_delete;
CREATE TRIGGER catalog_publication_strains_delete AFTER DELETE ON strains
BEGIN
    INSERT OR REPLACE INTO catalog_entity_deletions VALUES ('strain', OLD.canonical_name, OLD.aliases);
    INSERT OR IGNORE INTO catalog_entity_deletions
    SELECT entity_type, old_name, NULL FROM catalog_entity_renames WHERE entity_type = 'strain' AND record_id = OLD.id;
    DELETE FROM catalog_entity_renames WHERE entity_type = 'strain' AND record_id = OLD.id;
    UPDATE catalog_publication_state SET revision = revision + 1 WHERE id = 1;
END;

DROP TRIGGER IF EXISTS catalog_publication_brands_insert;
CREATE TRIGGER catalog_publication_brands_insert AFTER INSERT ON brands
BEGIN
    UPDATE catalog_publication_state SET revision = revision + 1 WHERE id = 1;
END;

DROP TRIGGER IF EXISTS catalog_publication_brands_update;
CREATE TRIGGER catalog_publication_brands_update AFTER UPDATE ON brands
BEGIN
    INSERT OR REPLACE INTO catalog_entity_renames
    SELECT 'brand', OLD.canonical_name, NEW.id WHERE OLD.canonical_name <> NEW.canonical_name COLLATE NOCASE;
    UPDATE catalog_publication_state SET revision = revision + 1 WHERE id = 1;
END;

DROP TRIGGER IF EXISTS catalog_publication_brands_delete;
CREATE TRIGGER catalog_publication_brands_delete AFTER DELETE ON brands
BEGIN
    INSERT OR REPLACE INTO catalog_entity_deletions VALUES ('brand', OLD.canonical_name, OLD.aliases);
    INSERT OR IGNORE INTO catalog_entity_deletions
    SELECT entity_type, old_name, NULL FROM catalog_entity_renames WHERE entity_type = 'brand' AND record_id = OLD.id;
    DELETE FROM catalog_entity_renames WHERE entity_type = 'brand' AND record_id = OLD.id;
    UPDATE catalog_publication_state SET revision = revision + 1 WHERE id = 1;
END;

DROP TRIGGER IF EXISTS catalog_publication_retailers_insert;
CREATE TRIGGER catalog_publication_retailers_insert AFTER INSERT ON retailers
BEGIN
    UPDATE catalog_publication_state SET revision = revision + 1 WHERE id = 1;
END;

DROP TRIGGER IF EXISTS catalog_publication_retailers_update;
CREATE TRIGGER catalog_publication_retailers_update AFTER UPDATE ON retailers
BEGIN
    UPDATE catalog_publication_state SET revision = revision + 1 WHERE id = 1;
END;

DROP TRIGGER IF EXISTS catalog_publication_retailers_delete;
CREATE TRIGGER catalog_publication_retailers_delete AFTER DELETE ON retailers
BEGIN
    INSERT OR REPLACE INTO catalog_entity_deletions VALUES ('retailer', coalesce(nullif(OLD.license_id, ''), OLD.source_key), OLD.aliases);
    UPDATE catalog_publication_state SET revision = revision + 1 WHERE id = 1;
END;

DROP TRIGGER IF EXISTS catalog_publication_entity_aliases_insert;
CREATE TRIGGER catalog_publication_entity_aliases_insert AFTER INSERT ON entity_aliases
BEGIN
    UPDATE catalog_publication_state SET revision = revision + 1 WHERE id = 1;
END;

DROP TRIGGER IF EXISTS catalog_publication_catalog_retailer_redirects_insert;
CREATE TRIGGER catalog_publication_catalog_retailer_redirects_insert AFTER INSERT ON catalog_retailer_redirects
BEGIN
    UPDATE catalog_publication_state SET revision = revision + 1 WHERE id = 1;
END;

DROP TRIGGER IF EXISTS catalog_publication_entity_aliases_update;
CREATE TRIGGER catalog_publication_entity_aliases_update AFTER UPDATE ON entity_aliases
BEGIN
    UPDATE catalog_publication_state SET revision = revision + 1 WHERE id = 1;
END;

DROP TRIGGER IF EXISTS catalog_publication_catalog_retailer_redirects_update;
CREATE TRIGGER catalog_publication_catalog_retailer_redirects_update AFTER UPDATE ON catalog_retailer_redirects
BEGIN
    UPDATE catalog_publication_state SET revision = revision + 1 WHERE id = 1;
END;

DROP TRIGGER IF EXISTS catalog_publication_entity_aliases_delete;
CREATE TRIGGER catalog_publication_entity_aliases_delete AFTER DELETE ON entity_aliases
BEGIN
    UPDATE catalog_publication_state SET revision = revision + 1 WHERE id = 1;
END;

DROP TRIGGER IF EXISTS catalog_publication_catalog_retailer_redirects_delete;
CREATE TRIGGER catalog_publication_catalog_retailer_redirects_delete AFTER DELETE ON catalog_retailer_redirects
BEGIN
    UPDATE catalog_publication_state SET revision = revision + 1 WHERE id = 1;
END;
