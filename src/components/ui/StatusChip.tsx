import type { ReactNode } from "react";
import { statusTone, type Status } from "../../lib/ui";

export type StatusChipProps = { status: Status; children: ReactNode };

export default function StatusChip({ status, children }: StatusChipProps) {
  return <span className={statusTone(status)}>{children}</span>;
}
