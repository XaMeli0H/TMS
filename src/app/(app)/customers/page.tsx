import type { Metadata } from "next";
import { customerColumns } from "@/components/customers/customer-columns";
import { renderCustomerDetail, renderCustomerForm } from "@/components/customers/customer-detail";
import { MasterListPage } from "@/components/masterdata/master-list-page";
import { CUSTOMER_FILTERS, CUSTOMER_LIST } from "@/lib/customers/list";
import type { Customer } from "@/types/database";

export const metadata: Metadata = { title: "Customers · TMS" };

export default async function CustomersPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <MasterListPage<Customer>
      module="customers"
      title="Customers"
      newLabel="New customer"
      pathname="/customers"
      tableKey="customers"
      spec={CUSTOMER_LIST}
      columns={customerColumns}
      filters={CUSTOMER_FILTERS}
      searchParams={await searchParams}
      empty={{ title: "No customers yet", body: "Add the brokers and shippers you haul for to book loads for them." }}
      recordLabel={(r) => r.name}
      renderDetail={renderCustomerDetail}
      renderForm={renderCustomerForm}
    />
  );
}
