LOCK TABLE app.identity_recovery_deliveries IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM app.identity_recovery_deliveries WHERE invitation_id IS NOT NULL) THEN
    RAISE EXCEPTION 'Staff invitation delivery history exists; retain migration 056 and disable the feature instead.';
  END IF;
END $$;

ALTER TABLE app.identity_recovery_deliveries
  DROP CONSTRAINT identity_delivery_single_token,
  DROP COLUMN invitation_id;
