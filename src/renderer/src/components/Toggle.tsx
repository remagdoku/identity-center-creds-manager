interface ToggleProps {
  checked: boolean;
  disabled?: boolean;
  label: string;
  onChange(checked: boolean): void;
}

/** Accessible on/off switch (a styled checkbox with role="switch"). */
export function Toggle({ checked, disabled, label, onChange }: ToggleProps) {
  return (
    <label className="toggle">
      <input
        type="checkbox"
        role="switch"
        checked={checked}
        disabled={disabled}
        aria-label={label}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span className="toggle-track" aria-hidden="true">
        <span className="toggle-knob" />
      </span>
    </label>
  );
}
