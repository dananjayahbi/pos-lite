-- Additive enum values so a tenant can create a COD payment method and record
-- COD sales/payments. Existing rows and enum values are untouched.

ALTER TYPE "PaymentMethod" ADD VALUE IF NOT EXISTS 'COD';
ALTER TYPE "PaymentLegMethod" ADD VALUE IF NOT EXISTS 'COD';
ALTER TYPE "PaymentMethodBehavior" ADD VALUE IF NOT EXISTS 'COD';
