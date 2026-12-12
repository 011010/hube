-- Ownership. Existing rows belong to the bootstrap admin, which is created at
-- startup before this migration runs on an upgraded database. Every owned
-- table gets user_id plus an index for the per-user listing queries.
ALTER TABLE tasks ADD COLUMN user_id TEXT REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE events ADD COLUMN user_id TEXT REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE apps ADD COLUMN user_id TEXT REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE notes ADD COLUMN user_id TEXT REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE folders ADD COLUMN user_id TEXT REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE projects ADD COLUMN user_id TEXT REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE wishlist_items ADD COLUMN user_id TEXT REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE diagrams ADD COLUMN user_id TEXT REFERENCES users(id) ON DELETE CASCADE;

CREATE INDEX idx_tasks_user_id ON tasks(user_id);
CREATE INDEX idx_events_user_id ON events(user_id);
CREATE INDEX idx_apps_user_id ON apps(user_id);
CREATE INDEX idx_notes_user_id ON notes(user_id);
CREATE INDEX idx_folders_user_id ON folders(user_id);
CREATE INDEX idx_projects_user_id ON projects(user_id);
CREATE INDEX idx_wishlist_items_user_id ON wishlist_items(user_id);
CREATE INDEX idx_diagrams_user_id ON diagrams(user_id);

-- UI preferences are per user; the settings table keeps the global
-- (admin-only) integration values.
CREATE TABLE IF NOT EXISTS user_settings (
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key        TEXT NOT NULL,
  value      TEXT NOT NULL DEFAULT '',
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, key)
);

-- Idempotency keys are scoped per user: two users replaying the same
-- client-generated key must not see each other's response.
ALTER TABLE idempotency_keys ADD COLUMN user_id TEXT NOT NULL DEFAULT '';
CREATE INDEX idx_idempotency_keys_user_id ON idempotency_keys(user_id);
