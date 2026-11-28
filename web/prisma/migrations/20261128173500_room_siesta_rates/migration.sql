ALTER TABLE `Room`
  ADD COLUMN `siestaRateMin` DECIMAL(10,2) NULL,
  ADD COLUMN `siestaRateMax` DECIMAL(10,2) NULL;

UPDATE `Room`
SET `siestaRateMin` = 10000.00, `siestaRateMax` = 10000.00
WHERE `number` = '202';

UPDATE `Room`
SET `siestaRateMin` = 10000.00, `siestaRateMax` = 15000.00
WHERE `number` IN ('107', '404');
