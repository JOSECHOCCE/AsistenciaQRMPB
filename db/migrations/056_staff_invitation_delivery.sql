ALTER TABLE app.identity_recovery_deliveries
  ADD COLUMN invitation_id UUID UNIQUE REFERENCES app.invitations(id) ON DELETE CASCADE,
  ADD CONSTRAINT identity_delivery_single_token CHECK (invitation_id IS NULL OR token_id IS NULL);
