-- Instructor-configured, version-stable outbound parameter names and fixed fields.
-- Existing links retain default parameter names and have no fixed fields.
ALTER TABLE links ADD COLUMN parameter_names_json TEXT NOT NULL DEFAULT '{}';
ALTER TABLE links ADD COLUMN fixed_params_json TEXT NOT NULL DEFAULT '{}';
ALTER TABLE links ADD COLUMN forward_participation INTEGER NOT NULL DEFAULT 0
  CHECK(forward_participation IN (0,1));
