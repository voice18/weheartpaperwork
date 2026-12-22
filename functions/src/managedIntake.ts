export type IntakeDriver = { name: string; cdlNumber: string; cdlClass: string; cdlState: string;
  cdlExpiration: string; medicalExpiration: string };
export type IntakeVehicle = { type: "truck" | "trailer"; unitNumber: string; vin: string;
  registrationPermanent: boolean; registrationVerification: string;
  registrationExpiration: string; inspectionExpiration: string };
export type ManagedIntake = { drivers: IntakeDriver[]; vehicles: IntakeVehicle[] };

const stateCodes: Record<string, string> = Object.fromEntries([
  ["Alabama", "AL"], ["Alaska", "AK"], ["Arizona", "AZ"], ["Arkansas", "AR"],
  ["California", "CA"], ["Colorado", "CO"], ["Connecticut", "CT"], ["Delaware", "DE"],
  ["District of Columbia", "DC"], ["Florida", "FL"], ["Georgia", "GA"], ["Hawaii", "HI"],
  ["Idaho", "ID"], ["Illinois", "IL"], ["Indiana", "IN"], ["Iowa", "IA"],
  ["Kansas", "KS"], ["Kentucky", "KY"], ["Louisiana", "LA"], ["Maine", "ME"],
  ["Maryland", "MD"], ["Massachusetts", "MA"], ["Michigan", "MI"], ["Minnesota", "MN"],
  ["Mississippi", "MS"], ["Missouri", "MO"], ["Montana", "MT"], ["Nebraska", "NE"],
  ["Nevada", "NV"], ["New Hampshire", "NH"], ["New Jersey", "NJ"], ["New Mexico", "NM"],
  ["New York", "NY"], ["North Carolina", "NC"], ["North Dakota", "ND"], ["Ohio", "OH"],
  ["Oklahoma", "OK"], ["Oregon", "OR"], ["Pennsylvania", "PA"], ["Rhode Island", "RI"],
  ["South Carolina", "SC"], ["South Dakota", "SD"], ["Tennessee", "TN"], ["Texas", "TX"],
  ["Utah", "UT"], ["Vermont", "VT"], ["Virginia", "VA"], ["Washington", "WA"],
  ["West Virginia", "WV"], ["Wisconsin", "WI"], ["Wyoming", "WY"],
].map(([name, code]) => [name.toUpperCase(), code]));
const validStateCodes = new Set(Object.values(stateCodes));

function clean(value: unknown, limit: number, field: string): string {
  if (typeof value !== "string") throw new Error(`${field}: enter text.`);
  const result = value.trim();
  if (result.length > limit) throw new Error(`${field}: use no more than ${limit} characters.`);
  if (/[\x00-\x1f\x7f]/.test(result))
    throw new Error(`${field}: remove line breaks or other nonprinting characters.`);
  return result;
}
function date(value: unknown, field: string): string {
  const result = clean(value, 10, field);
  const parsed = new Date(result + "T00:00:00Z");
  if (result && (!/^\d{4}-\d{2}-\d{2}$/.test(result) || Number.isNaN(parsed.getTime()) ||
    parsed.toISOString().slice(0, 10) !== result))
    throw new Error(`${field}: enter a real date in YYYY-MM-DD format.`);
  return result;
}
export function managedIntake(value: unknown, areas: { drivers: boolean; fleet: boolean }): ManagedIntake {
  const input = value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : {};
  const driverRows = input.drivers ?? [];
  const vehicleRows = input.vehicles ?? [];
  if (!Array.isArray(driverRows) || !Array.isArray(vehicleRows) || driverRows.length > 100 || vehicleRows.length > 200)
    throw new Error("The intake can include up to 100 drivers and 200 vehicles.");
  if ((!areas.drivers && driverRows.length) || (!areas.fleet && vehicleRows.length))
    throw new Error("Only list units in areas you selected.");
  const drivers = driverRows.map((raw, index) => {
    const row = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
    const label = `Driver ${index + 1}`;
    const name = clean(row.name, 100, `${label} name`);
    const cdlNumber = clean(row.cdlNumber, 40, `${label} CDL number`).toUpperCase();
    const cdlClass = clean(row.cdlClass, 1, `${label} CDL class`).toUpperCase();
    const enteredState = clean(row.cdlState, 20, `${label} issuing state`).toUpperCase();
    const cdlState = stateCodes[enteredState] || enteredState;
    if (!name || !cdlNumber || !/^[ABC]$/.test(cdlClass) || !validStateCodes.has(cdlState))
      throw new Error(`${label}: enter a name, CDL number, class A/B/C, and a US issuing state name or two-letter code.`);
    return { name, cdlNumber, cdlClass, cdlState,
      cdlExpiration: date(row.cdlExpiration ?? "", `${label} CDL expiration`),
      medicalExpiration: date(row.medicalExpiration ?? "", `${label} medical expiration`) };
  });
  const vehicles = vehicleRows.map((raw, index) => {
    const row = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
    const type = row.type;
    const label = `${type === "truck" ? "Truck" : type === "trailer" ? "Trailer" : "Vehicle"} ${index + 1}`;
    const unitNumber = clean(row.unitNumber, 40, `${label} unit number`);
    const vin = clean(row.vin, 40, `${label} VIN or serial number`).toUpperCase();
    if ((type !== "truck" && type !== "trailer") || !unitNumber || vin.length < 5)
      throw new Error(`${label}: enter a unit number and a VIN or serial number of at least five characters.`);
    const registrationPermanent = row.registrationPermanent === true;
    const registrationVerification = clean(row.registrationVerification ?? "", 300,
      `${label} permanent registration source`);
    if (registrationPermanent && type !== "trailer")
      throw new Error(`${label}: only a trailer can have permanent registration here.`);
    if (registrationPermanent && registrationVerification.length < 8)
      throw new Error(`${label}: note the document or source confirming permanent registration.`);
    const registrationExpiration = date(row.registrationExpiration ?? "", `${label} registration expiration`);
    if (registrationPermanent && registrationExpiration)
      throw new Error(`${label}: leave the registration expiration blank for a permanent plate.`);
    return { type, unitNumber, vin,
      registrationPermanent, registrationVerification, registrationExpiration,
      inspectionExpiration: date(row.inspectionExpiration ?? "", `${label} inspection expiration`) } as IntakeVehicle;
  });
  if (new Set(drivers.map(row => `${row.cdlState}:${row.cdlNumber.replace(/[^A-Z0-9]/g, "")}`)).size !== drivers.length)
    throw new Error("A driver's CDL is listed more than once.");
  if (new Set(vehicles.map(row => row.vin)).size !== vehicles.length)
    throw new Error("A vehicle VIN or serial number is listed more than once.");
  return { drivers, vehicles };
}
