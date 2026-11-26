-- Reviewed: new columns are placed next to related columns (AFTER), and the
-- commute question becomes a plain yes/no (Y = remote work only, no text input).
ALTER TABLE `business_profile` DROP CONSTRAINT `ck_business_profile_approval`;--> statement-breakpoint
ALTER TABLE `job_assignment` DROP CONSTRAINT `ck_job_assignment_status`;--> statement-breakpoint
DROP INDEX `idx_business_profile_approval` ON `business_profile`;--> statement-breakpoint
ALTER TABLE `job_assignment` MODIFY COLUMN `proposed_at` datetime DEFAULT CURRENT_TIMESTAMP;--> statement-breakpoint
ALTER TABLE `phone_verification` ADD `role` varchar(20) NOT NULL AFTER `phone`;--> statement-breakpoint
ALTER TABLE `phone_verification` ADD `auth_type` varchar(10) NOT NULL AFTER `role`;--> statement-breakpoint
ALTER TABLE `senior_profile` ADD `senior_selection` int AFTER `program_type`;--> statement-breakpoint
ALTER TABLE `job_assignment` ADD CONSTRAINT `ck_job_assignment_status` CHECK (status IN ('DRAFT','PENDING_APPROVAL','PROPOSED','ACCEPTED','REJECTED','CANCELED'));--> statement-breakpoint
ALTER TABLE `phone_verification` ADD CONSTRAINT `ck_phone_verification_role` CHECK (role IN ('SENIOR','ORG_STAFF','BUSINESS'));--> statement-breakpoint
ALTER TABLE `phone_verification` ADD CONSTRAINT `ck_phone_verification_auth_type` CHECK (auth_type IN ('LOGIN','SIGNUP'));--> statement-breakpoint
ALTER TABLE `business_profile` DROP COLUMN `approval_status`;--> statement-breakpoint
ALTER TABLE `profile_field` DROP COLUMN `is_initial`;
--> statement-breakpoint
UPDATE `profile_item` SET `label` = '통근에 어려움이 있나요?' WHERE `code` = 'COMMUTE_CONSTRAINT';
