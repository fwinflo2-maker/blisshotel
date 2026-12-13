-- Correction demandée par l'administrateur : après la dépense de 5 000 XAF (petit-déjeuner de la veille),
-- le montant compté de la caisse de Mr Amour Mbemba du 13/12/2026 est de 43 500 XAF.
-- Sans effet si la caisse n'est plus dans l'état attendu.
INSERT INTO `AuditLog` (`id`, `actorId`, `action`, `result`, `targetId`, `details`, `createdAt`)
SELECT CONCAT('cash-fix2-', `id`), NULL, 'CASH_COUNT_CORRECTION', 'SUCCESS', `id`,
  JSON_OBJECT(
    'expectedCash', `expectedCash`,
    'before', `countedAmount`,
    'after', '43500.00',
    'reason', 'Dépense de 5 000 sortie de la caisse',
    'by', 'Administrateur (correction par migration)'
  ),
  CURRENT_TIMESTAMP(3)
FROM `CashSession`
WHERE `id` = 'cmxm8lofa0005pb7y9bmxv21j' AND `countedAmount` = 48500 AND `expectedCash` = 43500;

UPDATE `ReceptionShiftReport` AS r
JOIN `CashSession` AS s ON s.`id` = r.`cashSessionId`
SET r.`summary` = JSON_ARRAY_APPEND(
  JSON_SET(r.`summary`, '$.cash.countedAmount', '43500.00', '$.cash.variance', '0.00'),
  '$.corrections',
  JSON_OBJECT(
    'at', DATE_FORMAT(UTC_TIMESTAMP(), '%Y-%m-%dT%H:%i:%sZ'),
    'by', 'Administrateur',
    'before', '48500.00',
    'after', '43500.00',
    'reason', 'Dépense de 5 000 sortie de la caisse'
  ))
WHERE s.`id` = 'cmxm8lofa0005pb7y9bmxv21j' AND s.`countedAmount` = 48500 AND s.`expectedCash` = 43500;

UPDATE `CashSession`
SET `countedAmount` = 43500, `variance` = 0
WHERE `id` = 'cmxm8lofa0005pb7y9bmxv21j' AND `countedAmount` = 48500 AND `expectedCash` = 43500;
