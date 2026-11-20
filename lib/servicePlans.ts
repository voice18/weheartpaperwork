// Client estimates and backend quotes share a single source of rate truth.
export {
  DQ_FILE_SETUP_CENTS,
  SERVICE_RATES_CENTS,
  SERVICE_SETUP_CENTS,
  driverBand,
  servicePrice,
} from "../functions/src/servicePlans";
export type { DriverBand, ServicePlan, ServicePrice } from "../functions/src/servicePlans";
