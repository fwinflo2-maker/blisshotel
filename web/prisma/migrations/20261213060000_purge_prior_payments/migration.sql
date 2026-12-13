-- Suppression demandée des encaissements « réservation antérieure » déjà saisis.
-- Chaque ligne est d'abord copiée dans le journal d'audit : elle reste consultable et restaurable.
INSERT INTO `AuditLog` (`id`, `actorId`, `action`, `result`, `targetId`, `details`, `createdAt`)
SELECT CONCAT('purge-', `id`), NULL, 'PLATFORM_PRIOR_PAYMENT_PURGE', 'SUCCESS', `id`,
  JSON_OBJECT(
    'amount', `amount`,
    'description', `description`,
    'clientId', `clientId`,
    'cashSessionId', `cashSessionId`,
    'paymentMethodId', `paymentMethodId`,
    'receivedBy', `receivedBy`,
    'idempotencyKey', `idempotencyKey`,
    'reference', `reference`,
    'inputAmount', `inputAmount`,
    'inputCurrency', `inputCurrency`,
    'createdAt', `createdAt`
  ),
  CURRENT_TIMESTAMP(3)
FROM `Payment`
WHERE `folioId` IS NULL
  AND `restaurantOrderId` IS NULL
  AND CAST(`description` AS BINARY) LIKE CAST('Réservation antérieure%' AS BINARY);

DELETE FROM `Payment`
WHERE `folioId` IS NULL
  AND `restaurantOrderId` IS NULL
  AND CAST(`description` AS BINARY) LIKE CAST('Réservation antérieure%' AS BINARY);
