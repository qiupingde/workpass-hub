-- Administrator-provisioned staff accounts (no public sign-up). Existing
-- accounts are not listed, so they keep signing in exactly as before.
CREATE TABLE `hr_staff_account` (
  `user_id` text PRIMARY KEY NOT NULL,
  `requires_password_change` integer DEFAULT true NOT NULL,
  `created_by` text NOT NULL,
  `created_at` integer NOT NULL
);
