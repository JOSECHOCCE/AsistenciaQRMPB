-- Preserve catalog identity and relationships when disabling future use.
ALTER TABLE app.levels ADD COLUMN active BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE app.grades ADD COLUMN active BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE app.shifts ADD COLUMN active BOOLEAN NOT NULL DEFAULT TRUE;
