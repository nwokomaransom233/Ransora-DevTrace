ALTER TABLE users DROP CONSTRAINT chk_users_role;

ALTER TABLE users
  ADD CONSTRAINT chk_users_role
  CHECK (role IN ('super_admin', 'admin', 'member'));

CREATE UNIQUE INDEX uq_users_single_super_admin
  ON users ((1))
  WHERE role = 'super_admin';
