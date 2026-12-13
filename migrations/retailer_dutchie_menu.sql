ALTER TABLE retailers ADD COLUMN dutchie_menu TEXT
  CHECK (dutchie_menu IS NULL OR (json_valid(dutchie_menu) AND json_type(dutchie_menu) = 'object'));
