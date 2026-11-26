CREATE TABLE `games` (
	`id` text PRIMARY KEY NOT NULL,
	`white` text,
	`black` text,
	`white_set` text,
	`black_set` text,
	`board` text NOT NULL,
	`moves` text DEFAULT '[]' NOT NULL,
	`ply` integer DEFAULT 0 NOT NULL,
	`status` text NOT NULL,
	`result` text,
	`created` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `games_white_idx` ON `games` (`white`,`created`);--> statement-breakpoint
CREATE INDEX `games_black_idx` ON `games` (`black`,`created`);--> statement-breakpoint
CREATE TABLE `purchases` (
	`player` text NOT NULL,
	`item` text NOT NULL,
	`price` integer NOT NULL,
	PRIMARY KEY(`player`, `item`)
);
