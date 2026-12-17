export interface SegmentOption<T extends string> {
  id: T;
  label: string;
  disabled?: boolean;
  title?: string;
}

interface Props<T extends string> {
  value: T;
  options: Array<SegmentOption<T>>;
  onChange: (v: T) => void;
  label?: string;
  size?: "sm" | "md";
}

export function Segmented<T extends string>({ value, options, onChange, label, size = "md" }: Props<T>) {
  return (
    <div className={`segmented segmented-${size}`} role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          role="radio"
          aria-checked={value === o.id}
          className={value === o.id ? "active" : ""}
          disabled={o.disabled}
          title={o.title}
          onClick={() => onChange(o.id)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
