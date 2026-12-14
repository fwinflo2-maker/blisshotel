-- Commerciale ayant amené le client (facultatif, sans commission en caisse).
ALTER TABLE `Reservation`
  ADD COLUMN `salesAgentName` VARCHAR(70) NULL,
  ADD COLUMN `salesAgentPhone` VARCHAR(25) NULL;
