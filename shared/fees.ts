// Single source of truth for platform fees. All amounts are in cents.
// Driver pays the spot price plus a service fee; the host keeps the spot price
// minus a platform commission.
export const DRIVER_FEE_RATE = 0.1;
export const DRIVER_FEE_MIN_CENTS = 300;
export const HOST_FEE_RATE = 0.1;

export function calculateFees(priceCents: number) {
  const driverFee = Math.max(DRIVER_FEE_MIN_CENTS, Math.round(priceCents * DRIVER_FEE_RATE));
  const hostFee = Math.round(priceCents * HOST_FEE_RATE);
  return {
    driverFee,
    hostFee,
    total: priceCents + driverFee, // what the driver pays
    platformFee: driverFee + hostFee, // what the platform keeps
    hostPayout: priceCents - hostFee, // what the host receives
  };
}
