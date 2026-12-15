/** Approved 2027 UCR registration fees, in cents, from plan.ucr.gov. */
export function ucrOfficialFeeCents(year: number, vehicles: number): number {
  if (year !== 2027 || !Number.isSafeInteger(vehicles) || vehicles < 0)
    throw new Error("Confirm the registration year and vehicle bracket before quoting UCR.");
  if (vehicles <= 2) return 4600;
  if (vehicles <= 5) return 13800;
  if (vehicles <= 20) return 27600;
  if (vehicles <= 100) return 96300;
  if (vehicles <= 1000) return 459200;
  return 4483600;
}
