-- The previous senior-offers branch created this same table as 0007.
-- Keep its recorded responses when that branch database upgrades to main + 0008.
CREATE TABLE IF NOT EXISTS `offer_response_receipt` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`senior_profile_id` bigint NOT NULL,
	`offer_id` bigint NOT NULL,
	`key_hash` varchar(64) NOT NULL,
	`body_hash` varchar(64) NOT NULL,
	`result` json NOT NULL,
	`created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
	`updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `offer_response_receipt_id` PRIMARY KEY(`id`),
	CONSTRAINT `uk_offer_response_key` UNIQUE(`senior_profile_id`,`key_hash`),
	CONSTRAINT `offer_response_receipt_senior_profile_id_senior_profile_id_fk` FOREIGN KEY (`senior_profile_id`) REFERENCES `senior_profile`(`id`) ON DELETE cascade ON UPDATE no action,
	CONSTRAINT `offer_response_receipt_offer_id_job_assignment_id_fk` FOREIGN KEY (`offer_id`) REFERENCES `job_assignment`(`id`) ON DELETE cascade ON UPDATE no action
);
