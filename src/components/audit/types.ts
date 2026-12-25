import type { AccountsResult, ChartConfig } from "@/lib/accounts";
import type { SocietyRecords } from "@/lib/societyRecords";
import type { useYearData } from "@/lib/useYearData";

/** What every tab of "For the auditor" is given. */
export interface AuditTabProps {
  societyId: string;
  yearId: string;
  /** /society/{id}/year/{yearId} */
  base: string;
  data: ReturnType<typeof useYearData>;
  accounts: AccountsResult;
  /** The year before, where its books are in the app. */
  previous: AccountsResult | null;
  /** The heads setup of this year. */
  chart: ChartConfig;
  records: SocietyRecords;
  /** May type into the records (also in a locked year). */
  canEdit: boolean;
}
