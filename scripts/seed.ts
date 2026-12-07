// Fills the LOCAL database with fictional demo data (npm run seed). Each step is
// idempotent and returns what the next steps need; a second run creates nothing.
// Later phases add their step below (master data, loads, telematics), taking
// the results of the steps before it. See supabase/seed/README.md.
import { openLocalSeed } from "./seed-steps/context";
import { seedCompanyFilesStep } from "./seed-steps/company-files";
import { seedDocumentsStep, seedHistoryPapersStep, seedRoomFilesStep } from "./seed-steps/documents";
import { seedExpensesStep } from "./seed-steps/expenses"; // Truck expenses (Phase 11)
import { seedFuelCardStep } from "./seed-steps/fuel-card"; // Fuel card import (0043)
import { seedNotificationsStep } from "./seed-steps/notifications"; // Notices (0049)
import { seedFoundation } from "./seed-steps/foundation";
import { seedChargesStep } from "./seed-steps/charges";
import { seedInvoicesStep } from "./seed-steps/invoices";
import { seedLoadsStep } from "./seed-steps/loads";
import { seedMaintenanceStep } from "./seed-steps/maintenance";
import { seedMasterDataStep } from "./seed-steps/master-data";
import { seedBoardLayoutStep } from "./seed-steps/board-layout"; // Board layout and Fleet lists (0045)
import { seedHomeTimeStep } from "./seed-steps/home-time"; // Planner home time (0051)
import { seedRouteMilesStep } from "./seed-steps/route-miles"; // Route miles (0044)
import { seedPayrollStep } from "./seed-steps/payroll"; // Payroll (Phase 10)
import { seedSafetyStep } from "./seed-steps/safety"; // Safety (Phase 7)
import { seedTelematicsStep } from "./seed-steps/telematics";
import { seedTripsStep } from "./seed-steps/trips"; // Trips (0046)

async function main() {
  const seed = await openLocalSeed();
  const foundation = await seedFoundation(seed);
  await seedMasterDataStep(seed, foundation);
  const loads = await seedLoadsStep(seed, foundation);
  await seedTelematicsStep(seed, foundation);
  // Route miles (0044): road legs for three demo lanes and actual miles on two delivered loads.
  await seedRouteMilesStep(seed, foundation, loads);
  // Trips (0046): one trip of two booked demo loads.
  await seedTripsStep(seed, foundation, loads);
  await seedBoardLayoutStep(seed, foundation); // Board layout and Fleet lists (0045)
  await seedHomeTimeStep(seed, foundation); // Planner home time (0051)
  await seedDocumentsStep(seed, foundation, loads);
  await seedRoomFilesStep(seed, foundation);
  await seedCompanyFilesStep(seed, foundation); // Files section and load comments (0048)
  // The history's papers (rate confirmation, BOL, POD), which its invoices need (company rules).
  await seedHistoryPapersStep(seed, foundation, loads);
  await seedInvoicesStep(seed, foundation, loads);
  await seedChargesStep(seed, foundation, loads); // Pending charge, commission, factored invoice (0047)
  await seedSafetyStep(seed, foundation); // Safety (Phase 7)
  // Maintenance (Phase 8): repair orders in every state.
  await seedMaintenanceStep(seed, foundation);
  // Payroll (Phase 10): pay terms, one-off amounts and settlements in every state, after the loads.
  await seedPayrollStep(seed, foundation);
  // Truck expenses (Phase 11): twelve weeks of fuel, tolls and the rest for the demo trucks, following the miles of the loads; expenses only.
  await seedExpensesStep(seed, foundation);
  // Fuel card import (0043): a fictional Fleet One report for the demo room, one line of it left without a truck.
  await seedFuelCardStep(seed, foundation);
  // Notices (0049): a few "Rate confirmation missing" for the demo dispatcher, after the loads and papers.
  await seedNotificationsStep(seed, foundation);
  console.log(seed.summary());
}

main().catch((e: unknown) => {
  console.error(`seed failed: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
