-- Apply once before deploying the catalog change. Existing brands remain unclassified.
ALTER TABLE brands ADD COLUMN white_label_status TEXT
  CHECK (white_label_status IN ('Yes', 'No', 'Unknown'));
