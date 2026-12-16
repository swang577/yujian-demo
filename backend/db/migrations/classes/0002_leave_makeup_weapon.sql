ALTER TABLE mod_classes.class_template
  ADD COLUMN weapon text,
  ADD CONSTRAINT class_template_weapon_chk CHECK (weapon IS NULL OR weapon IN ('foil', 'epee', 'sabre'));

ALTER TABLE mod_classes.enrollment
  ADD COLUMN leave_at timestamptz,
  ADD COLUMN leave_reason text,
  ADD COLUMN leave_by_membership_id uuid,
  ADD COLUMN makeup_for_enrollment_id uuid REFERENCES mod_classes.enrollment (id);

CREATE UNIQUE INDEX enrollment_one_makeup_uq
  ON mod_classes.enrollment (makeup_for_enrollment_id)
  WHERE makeup_for_enrollment_id IS NOT NULL AND status = 'enrolled';
