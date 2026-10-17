-- Migration 002 : import des pièces descriptives (CPS / CPT) — règles de métré et intitulés de lots
ALTER TABLE import_rows ADD COLUMN measurement_rules TEXT;
ALTER TABLE import_rows ADD COLUMN lot_name TEXT;
