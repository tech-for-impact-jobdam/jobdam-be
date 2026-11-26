CREATE TABLE `consent_event` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`member_id` bigint NOT NULL,
	`purpose` varchar(24) NOT NULL,
	`granted` boolean NOT NULL,
	`version` varchar(32) NOT NULL,
	`created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
	CONSTRAINT `consent_event_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `otp_request_lock` (
	`scope` varchar(64) NOT NULL,
	`touched_at` datetime NOT NULL,
	CONSTRAINT `otp_request_lock_scope` PRIMARY KEY(`scope`)
);
--> statement-breakpoint
CREATE TABLE `sessions` (
	`token_hash` varchar(64) NOT NULL,
	`member_id` bigint NOT NULL,
	`created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
	CONSTRAINT `sessions_token_hash` PRIMARY KEY(`token_hash`)
);
--> statement-breakpoint
CREATE TABLE `signup_receipt` (
	`verification_id` bigint NOT NULL,
	`request_key_hash` varchar(64) NOT NULL,
	`body_hash` varchar(64) NOT NULL,
	`session_hash` varchar(64) NOT NULL,
	`sealed_session` varchar(128) NOT NULL,
	`expires_at` datetime NOT NULL,
	CONSTRAINT `signup_receipt_verification_id` PRIMARY KEY(`verification_id`)
);
--> statement-breakpoint
ALTER TABLE `phone_verification` DROP CONSTRAINT `ck_phone_verification_auth_type`;--> statement-breakpoint
ALTER TABLE `phone_verification` MODIFY COLUMN `auth_type` varchar(10);--> statement-breakpoint
UPDATE `phone_verification` SET `auth_type` = NULL WHERE `role` = 'SENIOR';--> statement-breakpoint
ALTER TABLE `phone_verification` ADD `delivery_status` varchar(12) DEFAULT 'INACTIVE' NOT NULL;--> statement-breakpoint
ALTER TABLE `phone_verification` ADD `signup_token_hash` varchar(64);--> statement-breakpoint
ALTER TABLE `phone_verification` ADD `signup_token_expires_at` datetime;--> statement-breakpoint
ALTER TABLE `phone_verification` ADD `signup_token_used_at` datetime;--> statement-breakpoint
ALTER TABLE `phone_verification` ADD CONSTRAINT `uk_verification_signup_token` UNIQUE(`signup_token_hash`);--> statement-breakpoint
ALTER TABLE `consent_event` ADD CONSTRAINT `consent_event_member_id_member_id_fk` FOREIGN KEY (`member_id`) REFERENCES `member`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `sessions` ADD CONSTRAINT `sessions_member_id_member_id_fk` FOREIGN KEY (`member_id`) REFERENCES `member`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `signup_receipt` ADD CONSTRAINT `signup_receipt_verification_id_phone_verification_id_fk` FOREIGN KEY (`verification_id`) REFERENCES `phone_verification`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `signup_receipt` ADD CONSTRAINT `signup_receipt_session_hash_sessions_token_hash_fk` FOREIGN KEY (`session_hash`) REFERENCES `sessions`(`token_hash`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `idx_consent_event_member` ON `consent_event` (`member_id`,`created_at`,`id`);--> statement-breakpoint
CREATE INDEX `idx_otp_lock_touched` ON `otp_request_lock` (`touched_at`);--> statement-breakpoint
CREATE INDEX `idx_sessions_member` ON `sessions` (`member_id`);--> statement-breakpoint
CREATE INDEX `idx_signup_receipt_expiry` ON `signup_receipt` (`expires_at`);--> statement-breakpoint
ALTER TABLE `phone_verification` ADD CONSTRAINT `ck_verification_role_intent` CHECK ((role = 'SENIOR' AND auth_type IS NULL) OR (role IN ('ORG_STAFF','BUSINESS') AND auth_type IS NOT NULL AND auth_type IN ('LOGIN','SIGNUP')));
