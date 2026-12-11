-- D1 database "ext-usage" (binding DB of the kreative-koala-legal Worker). One counter per day, extension, version, language.
-- No identifier of any person or install, no address, no time finer than the UTC day.
CREATE TABLE IF NOT EXISTS ext_daily (
  day     TEXT    NOT NULL,   -- UTC calendar day YYYY-MM-DD
  ext     TEXT    NOT NULL,   -- allowlisted extension name
  version TEXT    NOT NULL,   -- manifest version, digits and dots
  lang    TEXT    NOT NULL,   -- browser UI language code, e.g. en-US
  n       INTEGER NOT NULL DEFAULT 0 CHECK (n >= 0),
  PRIMARY KEY (day, ext, version, lang)
) WITHOUT ROWID;
