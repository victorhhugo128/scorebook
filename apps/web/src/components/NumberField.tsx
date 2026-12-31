import React, { useState } from 'react';

interface Draft {
  text: string;
  /** What it changed the value to; null while it is not a value yet, as the "1" of "120". */
  applied: number | null;
}

export interface NumberFieldProps
  extends Omit<React.ComponentPropsWithoutRef<'input'>, 'type' | 'value' | 'onChange'> {
  value: number;
  min: number;
  max: number;
  /** Takes no fractions. */
  whole?: boolean;
  onChange: (value: number) => void;
}

/**
 * A number that can be typed. What is written stays as it is and changes the value as soon as it is
 * a valid one; what is left out of the limits is only brought into them on Enter or on leaving.
 */
export const NumberField: React.FC<NumberFieldProps> = ({
  value,
  min,
  max,
  whole = false,
  onChange,
  ...input
}) => {
  const [draft, setDraft] = useState<Draft | null>(null);
  // The value changed elsewhere after it took what was typed
  if (draft && draft.applied !== null && draft.applied !== value) setDraft(null);

  const settle = () => {
    const typed = Number(draft?.text);
    if (draft?.text && draft.applied === null && Number.isFinite(typed)) {
      const near = Math.min(max, Math.max(min, whole ? Math.round(typed) : typed));
      if (near !== value) onChange(near);
    }
    setDraft(null);
  };

  return (
    <input
      className="field number-field"
      {...input}
      type="number"
      min={min}
      max={max}
      value={draft?.text ?? value}
      onChange={(e) => {
        const text = e.target.value;
        const typed = Number(text);
        const isValid = text !== '' && typed >= min && typed <= max && (!whole || Number.isInteger(typed));
        setDraft({ text, applied: isValid ? typed : null });
        if (isValid && typed !== value) onChange(typed);
      }}
      onBlur={settle}
      onKeyDown={(e) => {
        if (e.key === 'Enter') settle();
      }}
    />
  );
};
