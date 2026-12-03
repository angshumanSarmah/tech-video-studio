PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_run_steps` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`run_id` integer NOT NULL,
	`stage` text NOT NULL,
	`beat_id` text,
	`status` text DEFAULT 'pending' NOT NULL,
	`created_by` text DEFAULT 'agent' NOT NULL,
	`source_label` text,
	`input_path` text,
	`output_path` text,
	`started_at` integer,
	`finished_at` integer,
	`error` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`run_id`) REFERENCES `runs`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "run_steps_source_ck" CHECK(("created_by" = 'external') = ("source_label" is not null))
);
--> statement-breakpoint
INSERT INTO `__new_run_steps`("id", "run_id", "stage", "beat_id", "status", "created_by", "source_label", "input_path", "output_path", "started_at", "finished_at", "error", "created_at") SELECT "id", "run_id", "stage", "beat_id", "status", "created_by", NULL, "input_path", "output_path", "started_at", "finished_at", "error", "created_at" FROM `run_steps`;--> statement-breakpoint
DROP TABLE `run_steps`;--> statement-breakpoint
ALTER TABLE `__new_run_steps` RENAME TO `run_steps`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `run_steps_run_stage_idx` ON `run_steps` (`run_id`,`stage`);