import { forwardRef, type ButtonHTMLAttributes } from "react";
import { KIND_CLASS, type ButtonKind } from "@/lib/buttonKinds";

export type ButtonVariant = "primary" | "secondary" | "danger" | "quiet";
export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant; kind?: ButtonKind; loading?: boolean };

const VARIANTS: Record<ButtonVariant, string> = {
  primary: "border-transparent bg-primary text-on-solid hover:bg-primary/90",
  secondary: "border-line bg-card text-fg hover:bg-inset",
  danger: "border-transparent bg-red text-on-solid hover:bg-red/90",
  quiet: "border-transparent bg-transparent text-fg2 hover:bg-inset hover:text-fg",
};

const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = "secondary", kind, loading = false, type = "button", disabled, className = "", children, ...rest },
  ref,
) {
  return (
    <button
      {...rest}
      ref={ref}
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      data-kind={kind}
      className={`inline-flex h-10 items-center justify-center gap-2 whitespace-nowrap rounded-lg border px-4 text-sm font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 disabled:cursor-not-allowed disabled:opacity-50 ${kind && variant !== "danger" ? KIND_CLASS[kind] : VARIANTS[variant]} ${className}`}
    >
      {loading && <span className="h-3.5 w-3.5 shrink-0 animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden />}
      {children}
    </button>
  );
});

export default Button;
