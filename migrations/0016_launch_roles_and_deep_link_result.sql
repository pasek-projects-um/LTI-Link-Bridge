-- Who opened the activity, taken from the signed Canvas roles, so that an
-- instructor's own test visits are never counted as student activity.
-- Rows written before this migration keep NULL (role not recorded).
ALTER TABLE launches ADD COLUMN launch_role TEXT;
ALTER TABLE launch_attempts ADD COLUMN launch_role TEXT;

-- The activity that a Deep Linking request created. Submitting the same form
-- twice returns that activity to Canvas again instead of failing or creating
-- a second one.
ALTER TABLE deep_link_contexts ADD COLUMN link_id TEXT;
