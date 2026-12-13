-- Ownership. Existing rows belong to the bootstrap admin, which is created at
-- startup before this migration runs on an upgraded database. Every owned
-- table gets user_id plus an index for the per-user listing queries.
--
-- user_id deliberately has no FOREIGN KEY: the legacy HUBE_API_TOKEN acts with
-- a synthetic identity that is not a users row, and the security boundary is
-- the per-user SQL filter, not referential integrity. Deleting an account
-- removes its rows explicitly (UserRepo.DeleteOwnedData).
ALTER TABLE tasks ADD COLUMN user_id TEXT;
ALTER TABLE events ADD COLUMN user_id TEXT;
ALTER TABLE apps ADD COLUMN user_id TEXT;
ALTER TABLE notes ADD COLUMN user_id TEXT;
ALTER TABLE folders ADD COLUMN user_id TEXT;
ALTER TABLE projects ADD COLUMN user_id TEXT;
ALTER TABLE wishlist_items ADD COLUMN user_id TEXT;
ALTER TABLE diagrams ADD COLUMN user_id TEXT;

CREATE INDEX idx_tasks_user_id ON tasks(user_id);
CREATE INDEX idx_events_user_id ON events(user_id);
CREATE INDEX idx_apps_user_id ON apps(user_id);
CREATE INDEX idx_notes_user_id ON notes(user_id);
CREATE INDEX idx_folders_user_id ON folders(user_id);
CREATE INDEX idx_projects_user_id ON projects(user_id);
CREATE INDEX idx_wishlist_items_user_id ON wishlist_items(user_id);
CREATE INDEX idx_diagrams_user_id ON diagrams(user_id);

-- UI preferences are per user; the settings table keeps the global
-- (admin-only) integration values. Like the ownership columns, user_id has no
-- foreign key because the legacy token acts with a synthetic identity;
-- account deletion cleans these rows in UserRepo.DeleteOwnedData.
CREATE TABLE IF NOT EXISTS user_settings (
  user_id    TEXT NOT NULL,
  key        TEXT NOT NULL,
  value      TEXT NOT NULL DEFAULT '',
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, key)
);

-- Idempotency keys are scoped per user: two users replaying the same
-- client-generated key must not see each other's response.
ALTER TABLE idempotency_keys ADD COLUMN user_id TEXT NOT NULL DEFAULT '';
CREATE INDEX idx_idempotency_keys_user_id ON idempotency_keys(user_id);
