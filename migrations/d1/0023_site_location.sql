-- Optional map-picked point for each site. Validation (both or neither,
-- inside Singapore) is enforced by the site.save service.
ALTER TABLE `hr_site` ADD `latitude` real;
ALTER TABLE `hr_site` ADD `longitude` real;
