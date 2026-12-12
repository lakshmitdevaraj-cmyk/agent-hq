import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState, type InputHTMLAttributes } from "react";
import { Search, X } from "lucide-react";
import { debounce } from "../../lib/ui";
import { FIELD } from "./field";

export type SearchBoxProps = Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange" | "type"> & {
  /** The query now in force. Changing it from outside (a "reset filters" button) replaces the typed text. */
  value: string;
  /** Called 300 ms after typing stops, and at once with "" on clear. */
  onSearch: (query: string) => void;
};

const SearchBox = forwardRef<HTMLInputElement, SearchBoxProps>(function SearchBox(
  { value, onSearch, className = "", placeholder = "Search", disabled, "aria-label": ariaLabel = "Search", ...rest },
  ref,
) {
  const [text, setText] = useState(value);
  const input = useRef<HTMLInputElement>(null);
  useImperativeHandle(ref, () => input.current as HTMLInputElement, []);

  const callback = useRef(onSearch);
  callback.current = onSearch;
  // The last query this box reported, so the parent echoing it back does not overwrite what is being typed.
  const sent = useRef(value);
  const send = useMemo(
    () => debounce((query: string) => {
      sent.current = query;
      callback.current(query);
    }, 300),
    [],
  );
  useEffect(() => send.cancel, [send]);
  useEffect(() => {
    if (value === sent.current) return;
    send.cancel();
    sent.current = value;
    setText(value);
  }, [value, send]);

  const clear = () => {
    send.cancel();
    sent.current = "";
    setText("");
    callback.current("");
    input.current?.focus();
  };

  return (
    // h-10: a flex row must not stretch this box, or the icon and the clear button drift off the field's centre.
    <div className="relative h-10 min-w-0">
      <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" aria-hidden />
      <input
        {...rest}
        ref={input}
        type="search"
        value={text}
        disabled={disabled}
        placeholder={placeholder}
        aria-label={ariaLabel}
        onChange={(e) => {
          setText(e.target.value);
          send(e.target.value);
        }}
        className={`${FIELD} !pl-9 !pr-10 [&::-webkit-search-cancel-button]:hidden ${className}`}
      />
      {text !== "" && !disabled && (
        <button
          type="button"
          onClick={clear}
          className="absolute right-1 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-md text-muted hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60"
          aria-label="Clear search"
        >
          <X size={16} aria-hidden />
        </button>
      )}
    </div>
  );
});

export default SearchBox;
