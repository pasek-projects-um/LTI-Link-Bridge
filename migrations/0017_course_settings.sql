-- Choices that each course's instructor makes. A course with no row has both
-- off, so nobody gains access and nothing new is kept until an instructor asks.
CREATE TABLE course_settings (
  deployment_id TEXT NOT NULL REFERENCES deployments(id),
  course_id TEXT NOT NULL,
  -- Teaching assistants may use this course's instructor pages, exports included.
  assistant_access INTEGER NOT NULL DEFAULT 0 CHECK(assistant_access IN (0,1)),
  -- Keep the numeric Canvas user ID in the protected identity mapping.
  keep_canvas_user_id INTEGER NOT NULL DEFAULT 0 CHECK(keep_canvas_user_id IN (0,1)),
  updated_at TEXT NOT NULL,
  PRIMARY KEY(deployment_id,course_id)
);
-- How this person was admitted, so that turning assistant access off also ends
-- the sessions that assistants already have open.
ALTER TABLE instructors ADD COLUMN access TEXT NOT NULL DEFAULT 'instructor'
  CHECK(access IN ('instructor','teaching_assistant'));
ALTER TABLE identities ADD COLUMN canvas_user_id TEXT;
