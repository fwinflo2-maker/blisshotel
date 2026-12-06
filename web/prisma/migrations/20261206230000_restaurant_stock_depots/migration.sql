-- Deux dépôts de stock pour le bar-restaurant :
--   MAIN  = dépôt principal (réserve, réception des achats)
--   SALES = dépôt ventes Blisshotel (stock du bar). RestaurantMenuItem.stockQuantity
--           reste le stock de ce dépôt : les ventes et inventaires existants ne changent pas.

ALTER TABLE `RestaurantMenuItem` ADD COLUMN `mainStockQuantity` DECIMAL(10, 2) NULL;

ALTER TABLE `RestaurantStockMovement`
  ADD COLUMN `depot` ENUM('MAIN', 'SALES') NOT NULL DEFAULT 'SALES',
  ADD COLUMN `unitCost` DECIMAL(10, 2) NULL,
  MODIFY `type` ENUM('SUPPLY', 'SALE', 'LOSS', 'INTERNAL_USE', 'ADJUSTMENT', 'COUNT', 'REVERSAL', 'TRANSFER_OUT', 'TRANSFER_IN') NOT NULL;

CREATE INDEX `RestaurantStockMovement_depot_createdAt_idx` ON `RestaurantStockMovement`(`depot`, `createdAt`);
