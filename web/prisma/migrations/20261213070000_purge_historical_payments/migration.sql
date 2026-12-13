-- Suppression demandée des règlements et commissions issus de « Saisir une réservation passée ».
-- Les réservations, folios et factures restent ; chaque ligne est copiée dans le journal d'audit avant effacement.
INSERT INTO `AuditLog` (`id`, `actorId`, `action`, `result`, `targetId`, `details`, `createdAt`)
SELECT CONCAT('purge-', `id`), NULL, 'PLATFORM_HISTORICAL_PAYMENT_PURGE', 'SUCCESS', `id`,
  JSON_OBJECT(
    'amount', `amount`,
    'description', `description`,
    'folioId', `folioId`,
    'clientId', `clientId`,
    'cashSessionId', `cashSessionId`,
    'paymentMethodId', `paymentMethodId`,
    'receivedBy', `receivedBy`,
    'idempotencyKey', `idempotencyKey`,
    'reference', `reference`,
    'createdAt', `createdAt`
  ),
  CURRENT_TIMESTAMP(3)
FROM `Payment`
WHERE (CAST(`idempotencyKey` AS BINARY) LIKE CAST('HIST-PAYMENT-%' AS BINARY)
  OR CAST(`idempotencyKey` AS BINARY) LIKE CAST('HIST-COMMISSION-%' AS BINARY));

DELETE FROM `Payment`
WHERE (CAST(`idempotencyKey` AS BINARY) LIKE CAST('HIST-PAYMENT-%' AS BINARY)
  OR CAST(`idempotencyKey` AS BINARY) LIKE CAST('HIST-COMMISSION-%' AS BINARY));
