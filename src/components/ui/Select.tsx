import { forwardRef, useId, type SelectHTMLAttributes } from "react";
import { FIELD, FIELD_LABEL } from "./field";

export type SelectOption = { value: string; label: string; disabled?: boolean };
export type SelectProps = SelectHTMLAttributes<HTMLSelectElement> & { label?: string; options?: SelectOption[] };

/** A native select. Pass `options`, or `<option>` / `<optgroup>` children (options come first when both are given). */
const Select = forwardRef<HTMLSelectElement, SelectProps>(function Select(
  { label, options, id, className = "", children, ...rest },
  ref,
) {
  const auto = useId();
  const fieldId = id ?? auto;
  const field = (
    <select {...rest} ref={ref} id={fieldId} className={`${FIELD} ${className}`}>
      {options?.map((o) => (
        <option key={o.value} value={o.value} disabled={o.disabled}>{o.label}</option>
      ))}
      {children}
    </select>
  );
  if (!label) return field;
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={fieldId} className={FIELD_LABEL}>{label}</label>
      {field}
    </div>
  );
});

export default Select;
