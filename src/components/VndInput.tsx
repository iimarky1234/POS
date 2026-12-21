interface VndInputProps {
  value: number;
  onChange: (value: number) => void;
  onKeyDown?: React.KeyboardEventHandler<HTMLInputElement>;
  placeholder?: string;
  className?: string;
  wrapperClassName?: string;
  required?: boolean;
  autoFocus?: boolean;
  id?: string;
}

function formatWithDots(num: number): string {
  const clean = Math.max(0, Math.round(num || 0));
  if (clean === 0) return '';
  return clean.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

export function VndInput({
  value,
  onChange,
  onKeyDown,
  placeholder = '0',
  className = '',
  wrapperClassName = '',
  required = false,
  autoFocus = false,
  id,
}: VndInputProps) {
  const display = formatWithDots(value);

  return (
    <div className={`relative ${wrapperClassName}`}>
      <input
        id={id}
        type="text"
        inputMode="numeric"
        required={required}
        autoFocus={autoFocus}
        value={display}
        placeholder={placeholder}
        onFocus={(e) => e.currentTarget.select()}
        onKeyDown={onKeyDown}
        onChange={(e) => {
          const digits = e.target.value.replace(/[^0-9]/g, '');
          onChange(digits ? Number(digits) : 0);
        }}
        className={`w-full pr-7 tabular-nums ${className}`}
      />
      <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-xs font-extrabold text-slate-500">
        đ
      </span>
    </div>
  );
}
