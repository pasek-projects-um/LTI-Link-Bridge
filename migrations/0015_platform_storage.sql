-- Bind the storage target to the original OIDC transaction, not the launch form.
ALTER TABLE oidc_states ADD COLUMN storage_target TEXT;
