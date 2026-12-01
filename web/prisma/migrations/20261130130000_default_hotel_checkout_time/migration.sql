UPDATE `HotelConfiguration`
SET `checkOutTime` = '12:00'
WHERE `id` = 1
  AND (`checkOutTime` IS NULL OR `checkOutTime` = '');
