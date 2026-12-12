import { forwardRef, useId, type InputHTMLAttributes } from "react";
import { FIELD, FIELD_LABEL } from "./field";

export type InputProps = InputHTMLAttributes<HTMLInputElement> & { label?: string };

const Input = forwardRef<HTMLInputElement, InputProps>(function Input({ label, id, className = "", ...rest }, ref) {
  const auto = useId();
  const fieldId = id ?? auto;
  const field = <input {...rest} ref={ref} id={fieldId} className={`${FIELD} ${className}`} />;
  if (!label) return field;
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={fieldId} className={FIELD_LABEL}>{label}</label>
      {field}
    </div>
  );
});

export default Input;
