-- A booking debits one session per slot and a cancellation puts them back with a `reversal` entry.
ALTER TABLE mod_packages.package_ledger DROP CONSTRAINT package_ledger_shape_chk;

ALTER TABLE mod_packages.package_ledger ADD CONSTRAINT package_ledger_shape_chk CHECK (
  (entry_type = 'debit' AND session_delta < 0 AND ref_check_in_type IS NOT NULL AND ref_check_in_id IS NOT NULL)
  OR (entry_type = 'reversal' AND session_delta > 0 AND ref_check_in_type IS NOT NULL AND ref_check_in_id IS NOT NULL)
  OR (entry_type = 'credit' AND session_delta > 0 AND ref_order_id IS NOT NULL AND ref_check_in_id IS NULL)
  OR (
    entry_type = 'adjustment'
    AND session_delta <> 0
    AND reason_code IS NOT NULL AND char_length(reason_code) > 0
    AND reason_text IS NOT NULL AND char_length(reason_text) > 0
    AND actor_membership_id IS NOT NULL
    AND ref_check_in_id IS NULL
  )
  OR (entry_type = 'expiry' AND session_delta < 0 AND ref_check_in_id IS NULL)
);

CREATE UNIQUE INDEX package_ledger_reversal_uq
  ON mod_packages.package_ledger (ref_check_in_type, ref_check_in_id)
  WHERE entry_type = 'reversal';
