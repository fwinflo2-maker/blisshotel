-- Fourchette tarifaire de la chambre 202 : 15 000 - 20 000 FCFA par nuit.
UPDATE Room
SET nightlyRateMin = '15000.00',
    nightlyRateMax = '20000.00'
WHERE number = '202';
