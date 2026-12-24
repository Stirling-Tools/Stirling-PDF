/**
 * Holds the viewer's interactions paused while the Measure tool is drawing, so
 * clicks on the page place points instead of selecting annotations or text.
 * Pan mode keeps them running, since panning is the viewer's.
 */
import { ViewerInteractionLock } from "@editor/components/viewer/ViewerInteractionLock";
import { useViewerIsPanning } from "@editor/components/viewer/useViewerIsPanning";
import { useMeasurements } from "@editor/contexts/MeasurementContext";

export function MeasureInteractionLock() {
  const { isToolOpen } = useMeasurements();
  const isPanning = useViewerIsPanning();
  return <ViewerInteractionLock active={isToolOpen && !isPanning} />;
}
