CREATE TABLE IF NOT EXISTS `records` (
  `owner` text NOT NULL,
  `kind` text NOT NULL,
  `id` text NOT NULL,
  `payload` text NOT NULL,
  `updated` text NOT NULL,
  `deleted` integer DEFAULT 0 NOT NULL,
  PRIMARY KEY (`owner`, `kind`, `id`)
);

CREATE INDEX IF NOT EXISTS `records_owner_deleted_updated`
  ON `records` (`owner`, `deleted`, `updated`);
