import { useState, type CSSProperties, type ReactNode } from "react";
import { ColorPicker } from "@mantine/core";
import { useTranslation } from "react-i18next";
import type { AnnotationToolId } from "@editor/components/viewer/viewerTypes";
import { AnnotationStyleSample } from "@editor/tools/annotate/AnnotationStyleSample";
import {
  TOOL_CONTROLS,
  toolWidth,
  withCurrent,
  type ColorControl,
  type ColorName,
  type ColorRole,
} from "@editor/tools/annotate/annotationToolControls";
import type {
  AnnotationStyle,
  TextAlignment,
} from "@editor/tools/annotate/rememberedAnnotationStyle";
import { Icon } from "@editor/ui/Icon";
import { SegmentedControl } from "@editor/ui/SegmentedControl";
import { Slider } from "@editor/ui/Slider";
import { Tabs } from "@editor/ui/Tabs";
import styles from "@editor/tools/annotate/AnnotationStyleControls.module.css";

type StylePatch = Partial<AnnotationStyle>;

const THICKEST_BAR_PX = 12;

const sameColor = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

interface ColorChoicesProps {
  control: ColorControl;
  value: string;
  label: string;
  onChange: (color: string) => void;
  onPreview: (color: string | null) => void;
}

function ColorChoices({
  control,
  value,
  label,
  onChange,
  onPreview,
}: ColorChoicesProps) {
  const { t } = useTranslation();
  const [isPickerOpen, setIsPickerOpen] = useState(false);
  const names: Record<ColorName, string> = {
    black: t("annotation.colorName.black", "Black"),
    red: t("annotation.colorName.red", "Red"),
    orange: t("annotation.colorName.orange", "Orange"),
    yellow: t("annotation.colorName.yellow", "Yellow"),
    green: t("annotation.colorName.green", "Green"),
    teal: t("annotation.colorName.teal", "Teal"),
    blue: t("annotation.colorName.blue", "Blue"),
    purple: t("annotation.colorName.purple", "Purple"),
    pink: t("annotation.colorName.pink", "Pink"),
  };
  const customLabel = t("annotation.customColor", "Custom color");

  const isNone = !value || value === "transparent";
  const choices = Object.entries(control.palette).map(([name, color]) => ({
    name: names[name as ColorName],
    color,
    isCurrent: sameColor(color, value),
  }));
  const isCustom = !isNone && !choices.some((choice) => choice.isCurrent);
  if (control.none !== undefined) {
    choices.unshift({
      name: t("annotation.noColor", "None"),
      color: control.none,
      isCurrent: isNone,
    });
  }

  return (
    <>
      <div role="group" aria-label={label} className={styles.swatches}>
        {choices.map(({ name, color, isCurrent }) => (
          <button
            key={name}
            type="button"
            className={styles.swatch}
            data-none={color === control.none || undefined}
            style={{ "--swatch": color || "transparent" } as CSSProperties}
            aria-label={name}
            aria-pressed={isCurrent}
            title={name}
            onClick={() => onChange(color)}
            onPointerEnter={() => onPreview(color)}
            onPointerLeave={() => onPreview(null)}
          />
        ))}
        <button
          type="button"
          className={styles.swatch}
          data-custom
          style={
            isCustom ? ({ "--swatch": value } as CSSProperties) : undefined
          }
          aria-label={customLabel}
          aria-pressed={isCustom}
          aria-expanded={isPickerOpen}
          title={customLabel}
          onClick={() => setIsPickerOpen((open) => !open)}
        />
      </div>
      {isPickerOpen && (
        <ColorPicker
          format="hex"
          size="sm"
          fullWidth
          value={isNone ? "#ffffff" : value}
          onChange={onChange}
          saturationLabel={t(
            "colorPicker.saturation",
            "Saturation and brightness",
          )}
          hueLabel={t("colorPicker.hue", "Hue")}
        />
      )}
    </>
  );
}

interface NumberChoicesProps {
  choices: number[];
  value: number;
  label: string;
  onChange: (value: number) => void;
  onPreview: (value: number | null) => void;
  renderChoice: (value: number) => ReactNode;
}

function NumberChoices({
  choices,
  value,
  label,
  onChange,
  onPreview,
  renderChoice,
}: NumberChoicesProps) {
  return (
    <SegmentedControl
      ariaLabel={label}
      fullWidth
      size="lg"
      className={styles.segments}
      value={String(value)}
      onChange={(next) => onChange(Number(next))}
      options={withCurrent(choices, value).map((choice) => ({
        value: String(choice),
        label: (
          <span
            className={styles.segment}
            onPointerEnter={() => onPreview(choice)}
            onPointerLeave={() => onPreview(null)}
          >
            {renderChoice(choice)}
          </span>
        ),
      }))}
    />
  );
}

interface AnnotationStyleControlsProps {
  tool: AnnotationToolId;
  toolLabel: string;
  style: AnnotationStyle;
  onStyleChange: (patch: StylePatch) => void;
}

/** A tool's style: a sample of the mark it draws, then one control per setting. */
export function AnnotationStyleControls({
  tool,
  toolLabel,
  style,
  onStyleChange,
}: AnnotationStyleControlsProps) {
  const { t } = useTranslation();
  const [colorTab, setColorTab] = useState<ColorRole | null>(null);
  const [preview, setPreview] = useState<StylePatch | null>(null);
  const controls = TOOL_CONTROLS[tool];
  if (!controls) return null;

  const { colors, width, textSizes, alignment, opacity } = controls;
  const colorControl =
    colors.find((control) => control.role === colorTab) ?? colors[0];
  const roleNames: Record<ColorRole, string> = {
    color: t("annotation.color", "Color"),
    stroke: t("annotation.stroke", "Stroke"),
    fill: t("annotation.fill", "Fill"),
    text: t("annotation.contents", "Text"),
    background: t("annotation.background", "Background"),
  };
  const opacityLabel = t("annotation.opacity", "Opacity");
  const formatNumber = (value: number) => String(Math.round(value * 10) / 10);

  return (
    <div className={styles.controls}>
      <span className={styles.name}>{toolLabel}</span>
      <div className={styles.sample}>
        <AnnotationStyleSample tool={tool} style={{ ...style, ...preview }} />
      </div>

      {colors.length > 1 && (
        <Tabs
          variant="underline"
          className={styles.tabs}
          ariaLabel={t("annotation.colorFor", "Color for")}
          activeKey={colorControl.role}
          onChange={setColorTab}
          items={colors.map((control) => ({
            key: control.role,
            label: roleNames[control.role],
          }))}
        />
      )}
      <ColorChoices
        key={colorControl.key}
        control={colorControl}
        value={style[colorControl.key]}
        label={roleNames[colorControl.role]}
        onChange={(color) => onStyleChange({ [colorControl.key]: color })}
        onPreview={(color) =>
          setPreview(color === null ? null : { [colorControl.key]: color })
        }
      />

      {width && (
        <NumberChoices
          label={t("annotation.strokeWidth", "Width")}
          choices={width.choices}
          value={toolWidth(width, style)}
          onChange={(value) => onStyleChange({ [width.key]: value })}
          onPreview={(value) =>
            setPreview(value === null ? null : { [width.key]: value })
          }
          renderChoice={(value) =>
            value === 0 ? (
              t("annotation.noBorder", "None")
            ) : (
              <>
                <span
                  className={styles.barSlot}
                  style={{ height: THICKEST_BAR_PX }}
                >
                  <span
                    className={styles.bar}
                    style={{ height: Math.min(value, THICKEST_BAR_PX) }}
                  />
                </span>
                {formatNumber(value)}
              </>
            )
          }
        />
      )}

      {textSizes && (
        <NumberChoices
          label={t("annotation.fontSize", "Font size")}
          choices={textSizes}
          value={style.textSize}
          onChange={(textSize) => onStyleChange({ textSize })}
          onPreview={(textSize) =>
            setPreview(textSize === null ? null : { textSize })
          }
          renderChoice={formatNumber}
        />
      )}

      {alignment && (
        <SegmentedControl<TextAlignment>
          ariaLabel={t("annotation.textAlignment", "Text Alignment")}
          fullWidth
          size="md"
          value={style.textAlignment}
          onChange={(textAlignment) => onStyleChange({ textAlignment })}
          options={[
            {
              value: "left",
              label: (
                <Icon
                  name="text-align-start"
                  size={18}
                  title={t("annotation.align.left", "Left")}
                />
              ),
            },
            {
              value: "center",
              label: (
                <Icon
                  name="text-align-center"
                  size={18}
                  title={t("annotation.align.center", "Center")}
                />
              ),
            },
            {
              value: "right",
              label: (
                <Icon
                  name="text-align-end"
                  size={18}
                  title={t("annotation.align.right", "Right")}
                />
              ),
            },
          ]}
        />
      )}

      {opacity && (
        <div className={styles.opacity}>
          <span aria-hidden="true">{opacityLabel}</span>
          <Slider
            aria-label={opacityLabel}
            min={0}
            max={100}
            step={1}
            showValue={false}
            inputSize="sm"
            value={style[opacity[0]]}
            onChange={(value) =>
              onStyleChange(
                Object.fromEntries(opacity.map((key) => [key, value])),
              )
            }
          />
          <span className={styles.opacityValue}>{style[opacity[0]]}%</span>
        </div>
      )}
    </div>
  );
}
