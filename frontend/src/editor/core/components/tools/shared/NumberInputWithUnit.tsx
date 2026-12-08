import { useState, useEffect, type ReactNode } from "react";
import { Text, NumberInput } from "@mantine/core";

interface NumberInputWithUnitProps {
  label: ReactNode;
  description?: ReactNode;
  /** An empty string leaves the box blank so `placeholder` can say what blank means. */
  value: number | "";
  onChange: (value: number | string) => void;
  unit: string;
  min?: number;
  max?: number;
  disabled?: boolean;
  placeholder?: string;
}

const NumberInputWithUnit = ({
  label,
  description,
  value,
  onChange,
  unit,
  min,
  max,
  disabled = false,
  placeholder,
}: NumberInputWithUnitProps) => {
  const [localValue, setLocalValue] = useState<number | string>(value);

  // Sync local value when external value changes
  useEffect(() => {
    setLocalValue(value);
  }, [value]);

  const handleBlur = () => {
    onChange(localValue);
  };

  return (
    <NumberInput
      label={label}
      description={description}
      placeholder={placeholder}
      value={localValue}
      onChange={setLocalValue}
      onBlur={handleBlur}
      min={min}
      max={max}
      disabled={disabled}
      style={{ flex: 1 }}
      rightSection={
        <Text size="sm" c="dimmed" pr="sm">
          {unit}
        </Text>
      }
      rightSectionWidth={unit.length * 8 + 20} // Dynamic width based on unit length
    />
  );
};

export default NumberInputWithUnit;
