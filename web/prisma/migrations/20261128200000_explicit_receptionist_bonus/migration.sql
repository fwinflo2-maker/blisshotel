ALTER TABLE `Reservation`
  ADD COLUMN `receptionistBonusEligible` BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN `receptionistBonusReason` VARCHAR(500) NULL;
