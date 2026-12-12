import type { Key, KeyboardEvent, MouseEvent, ReactNode } from "react";

export type Column<T> = {
  key: string;
  header: ReactNode;
  render: (row: T) => ReactNode;
  /** A number is pixels; a string is any CSS width. The column never gets narrower than this. */
  width?: number | string;
  align?: "left" | "center" | "right";
};

export type DataTableProps<T> = {
  columns: Column<T>[];
  rows: T[];
  rowKey: (row: T) => Key;
  onRowClick?: (row: T) => void;
  empty?: ReactNode;
  /** Height of the scrolling box. A number is pixels. */
  maxHeight?: number | string;
};

const ALIGN = { left: "text-left", center: "text-center", right: "text-right" } as const;
// A click or key press on one of these inside a row belongs to that control, not to the row.
const CONTROLS = "a,button,input,select,textarea,label";

export default function DataTable<T>({ columns, rows, rowKey, onRowClick, empty = "Nothing to show yet.", maxHeight = "70vh" }: DataTableProps<T>) {
  const click = (row: T) => (e: MouseEvent<HTMLTableRowElement>) => {
    if ((e.target as Element).closest(CONTROLS)) return;
    onRowClick?.(row);
  };
  const keyDown = (row: T) => (e: KeyboardEvent<HTMLTableRowElement>) => {
    if (e.target !== e.currentTarget || (e.key !== "Enter" && e.key !== " ")) return;
    e.preventDefault(); // Space would scroll the box
    onRowClick?.(row);
  };

  return (
    <div className="min-w-0 max-w-full overflow-auto rounded-lg border border-line bg-card" style={{ maxHeight }}>
      {/* border-separate: with collapsed borders the sticky header loses its line while scrolling */}
      <table className="w-full border-separate border-spacing-0 text-sm text-fg">
        <thead>
          <tr>
            {columns.map((c) => (
              <th
                key={c.key}
                scope="col"
                style={{ width: c.width, minWidth: c.width }}
                className={`sticky top-0 z-10 whitespace-nowrap border-b border-line bg-card px-3 py-2.5 text-label font-semibold text-fg2 ${ALIGN[c.align ?? "left"]}`}
              >
                {c.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td colSpan={columns.length || 1} className="px-3 py-8 text-center text-muted">{empty}</td>
            </tr>
          ) : (
            rows.map((row) => (
              <tr
                key={rowKey(row)}
                tabIndex={onRowClick ? 0 : undefined}
                onClick={onRowClick ? click(row) : undefined}
                onKeyDown={onRowClick ? keyDown(row) : undefined}
                className={`[&:last-child>td]:border-b-0 ${onRowClick ? "cursor-pointer hover:bg-inset focus-visible:bg-inset focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary" : ""}`}
              >
                {columns.map((c) => (
                  <td key={c.key} className={`border-b border-line px-3 py-2.5 align-top ${ALIGN[c.align ?? "left"]}`}>
                    {c.render(row)}
                  </td>
                ))}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}
