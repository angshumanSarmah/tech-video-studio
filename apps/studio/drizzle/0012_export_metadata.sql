CREATE TABLE `export_metadata` (
	`export_id` integer PRIMARY KEY NOT NULL,
	`status` text NOT NULL,
	`titles` text DEFAULT '[]' NOT NULL,
	`chosen_title` integer,
	`description` text DEFAULT '' NOT NULL,
	`hashtags` text DEFAULT '[]' NOT NULL,
	`error` text,
	`spec_version_id` integer NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`export_id`) REFERENCES `exports`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`spec_version_id`) REFERENCES `spec_versions`(`id`) ON UPDATE no action ON DELETE cascade
);
