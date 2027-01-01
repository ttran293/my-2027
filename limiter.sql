CREATE SCHEMA IF NOT EXISTS journal_private;
CREATE TABLE IF NOT EXISTS journal_private.pin_budget (
  singleton boolean PRIMARY KEY CHECK (singleton),
  attempts timestamptz[] NOT NULL DEFAULT '{}'
);
INSERT INTO journal_private.pin_budget (singleton) VALUES (true)
ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION journal_private.allow_pin_attempt()
RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE
  history timestamptz[];
  stamp timestamptz;
BEGIN
  SELECT attempts INTO STRICT history FROM journal_private.pin_budget
    WHERE singleton FOR UPDATE;
  stamp := clock_timestamp();
  history := ARRAY(SELECT t FROM unnest(history) AS t
                   WHERE t > stamp - interval '1 hour');
  IF cardinality(history) >= 20 OR
     (SELECT count(*) FROM unnest(history) AS t
      WHERE t > stamp - interval '1 minute') >= 5 THEN
    RETURN false;
  END IF;
  UPDATE journal_private.pin_budget SET attempts = history || stamp WHERE singleton;
  RETURN true;
END $$;

ALTER TABLE journal_private.pin_budget
  ADD COLUMN IF NOT EXISTS last_step bigint NOT NULL DEFAULT -1;

-- The attempt check locks the singleton until this whole call commits.
CREATE OR REPLACE FUNCTION journal_private.claim_totp(candidate bigint)
RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  IF NOT journal_private.allow_pin_attempt() THEN RETURN 'limit'; END IF;
  UPDATE journal_private.pin_budget SET last_step = candidate
    WHERE singleton AND candidate > last_step;
  IF FOUND THEN RETURN 'ok'; END IF;
  RETURN 'invalid';
END $$;

-- Exercise both windows inside a subtransaction, restoring the previous budget.
DO $$
BEGIN
  UPDATE journal_private.pin_budget SET attempts = '{}', last_step = -1 WHERE singleton;
  IF journal_private.claim_totp(-1) <> 'invalid' OR
     journal_private.claim_totp(100) <> 'ok' THEN RAISE EXCEPTION 'Code validation'; END IF;
  IF journal_private.claim_totp(100) <> 'invalid' OR
     journal_private.claim_totp(99) <> 'invalid' THEN RAISE EXCEPTION 'Replay'; END IF;
  IF journal_private.claim_totp(101) <> 'ok' THEN RAISE EXCEPTION 'New code'; END IF;
  IF journal_private.claim_totp(102) <> 'limit' THEN RAISE EXCEPTION 'Attempt limit'; END IF;
  UPDATE journal_private.pin_budget SET attempts = '{}' WHERE singleton;
  FOR i IN 1..5 LOOP
    IF NOT journal_private.allow_pin_attempt() THEN RAISE EXCEPTION 'Early limit'; END IF;
  END LOOP;
  IF journal_private.allow_pin_attempt() THEN RAISE EXCEPTION 'Minute limit'; END IF;
  UPDATE journal_private.pin_budget
    SET attempts = array_fill(clock_timestamp() - interval '2 minutes', ARRAY[20])
    WHERE singleton;
  IF journal_private.allow_pin_attempt() THEN RAISE EXCEPTION 'Hour limit'; END IF;
  UPDATE journal_private.pin_budget
    SET attempts = array_fill(clock_timestamp() - interval '61 minutes', ARRAY[20])
    WHERE singleton;
  IF NOT journal_private.allow_pin_attempt() THEN RAISE EXCEPTION 'Expiry'; END IF;
  RAISE SQLSTATE 'ZX001';
EXCEPTION WHEN SQLSTATE 'ZX001' THEN NULL;
END $$;
