-- Le profil « serveur(se) » devient « Caissier(ère) Bar-Restaurant ».
UPDATE `Role` SET `name` = 'Caissier(ère) Bar-Restaurant' WHERE `code` = 'BAR_SERVER';

-- Une commande confirmée par la réception est une consommation servie et imputée
-- au folio : les anciennes commandes restées « confirmées / en préparation /
-- prêtes » sont régularisées pour que les ventes servies soient complètes.
UPDATE `RestaurantOrder`
SET `status` = 'SERVED', `servedAt` = COALESCE(`servedAt`, `readyAt`, `preparedAt`, `confirmedAt`, `createdAt`)
WHERE `status` IN ('CONFIRMED', 'PREPARING', 'READY');

-- Les commandes payées immédiatement n'avaient pas d'heure de service.
UPDATE `RestaurantOrder` SET `servedAt` = COALESCE(`paidAt`, `createdAt`) WHERE `status` = 'SERVED' AND `servedAt` IS NULL;
