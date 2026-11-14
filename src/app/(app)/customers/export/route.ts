import { customerColumns } from "@/components/customers/customer-columns";
import { CUSTOMER_FILTERS, CUSTOMER_LIST } from "@/lib/customers/list";
import { csvExportResponse } from "@/lib/masterdata/export";
import type { Customer } from "@/types/database";

/** CSV of the customers list with the same URL state as /customers. */
export async function GET(request: Request) {
  return csvExportResponse<Customer>({ module: "customers", spec: CUSTOMER_LIST, filters: CUSTOMER_FILTERS, tableKey: "customers", columns: customerColumns, filename: "customers", request });
}
