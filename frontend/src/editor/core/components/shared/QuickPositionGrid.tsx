import { useState } from "react";
import { Button } from "@editor/ui/Button";
import styles from "@editor/components/shared/QuickPositionGrid.module.css";

/** 1 to 9, row by row from the top left. */
export type GridPosition = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;

const POSITIONS: readonly GridPosition[] = [1, 2, 3, 4, 5, 6, 7, 8, 9];

interface QuickPositionGridProps {
  selected: GridPosition | null;
  onSelect: (position: GridPosition) => void;
  /** Called with the tile under the pointer, or null when it leaves. */
  onHover?: (position: GridPosition | null) => void;
  /** Accessible names for the nine tiles, in the same order. */
  labels?: readonly string[];
  disabled?: boolean;
}

/**
 * Nine dashed tiles laid over a page preview; the parent must be positioned,
 * since the grid fills it.
 */
export function QuickPositionGrid({
  selected,
  onSelect,
  onHover,
  labels,
  disabled = false,
}: QuickPositionGridProps) {
  const [hovered, setHovered] = useState<GridPosition | null>(null);
  const hover = (position: GridPosition | null) => {
    setHovered(position);
    onHover?.(position);
  };

  return (
    <div className={styles.grid}>
      {POSITIONS.map((position, index) => {
        const highlighted = selected === position || hovered === position;
        return (
          <Button
            variant="tertiary"
            key={position}
            className={`${styles.tile} ${highlighted ? styles.tileSelected : ""} ${hovered === position ? styles.tileHovered : ""}`}
            aria-label={labels?.[index]}
            aria-pressed={selected === position}
            disabled={disabled}
            onClick={() => onSelect(position)}
            onMouseEnter={() => hover(position)}
            onMouseLeave={() => hover(null)}
          >
            {position}
          </Button>
        );
      })}
    </div>
  );
}
