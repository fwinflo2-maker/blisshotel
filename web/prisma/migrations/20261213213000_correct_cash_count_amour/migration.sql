-- Correction demandée par l'administrateur : montant compté mal saisi à la fermeture de la caisse
-- de Mr Amour Mbemba du 13/12/2026 (23 500 au lieu de 48 500 XAF).
-- Sans effet si la caisse n'est plus dans l'état attendu. L'ancien montant est conservé dans le journal d'audit.
INSERT INTO `AuditLog` (`id`, `actorId`, `action`, `result`, `targetId`, `details`, `createdAt`)
SELECT CONCAT('cash-fix-', `id`), NULL, 'CASH_COUNT_CORRECTION', 'SUCCESS', `id`,
  JSON_OBJECT(
    'expectedCash', `expectedCash`,
    'before', `countedAmount`,
    'after', '48500.00',
    'reason', 'Erreur de saisie du montant compté',
    'by', 'Administrateur (correction par migration)'
  ),
  CURRENT_TIMESTAMP(3)
FROM `CashSession`
WHERE `id` = 'cmxm8lofa0005pb7y9bmxv21j' AND `status` = 'CLOSED' AND `countedAmount` = 23500 AND `expectedCash` = 48500;

UPDATE `ReceptionShiftReport` AS r
JOIN `CashSession` AS s ON s.`id` = r.`cashSessionId`
SET r.`summary` = JSON_SET(r.`summary`,
  '$.cash.countedAmount', '48500.00',
  '$.cash.variance', '0.00',
  '$.corrections', JSON_ARRAY(JSON_OBJECT(
    'at', DATE_FORMAT(UTC_TIMESTAMP(), '%Y-%m-%dT%H:%i:%sZ'),
    'by', 'Administrateur',
    'before', '23500.00',
    'after', '48500.00',
    'reason', 'Erreur de saisie du montant compté'
  )))
WHERE s.`id` = 'cmxm8lofa0005pb7y9bmxv21j' AND s.`status` = 'CLOSED' AND s.`countedAmount` = 23500 AND s.`expectedCash` = 48500;

UPDATE `CashSession`
SET `countedAmount` = 48500, `variance` = 0
WHERE `id` = 'cmxm8lofa0005pb7y9bmxv21j' AND `status` = 'CLOSED' AND `countedAmount` = 23500 AND `expectedCash` = 48500;
