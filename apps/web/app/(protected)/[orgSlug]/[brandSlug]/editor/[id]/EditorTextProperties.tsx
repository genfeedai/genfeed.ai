import { FONT_FAMILY_METADATA } from '@genfeedai/contracts';
import { ColorInput } from '@ui/primitives/color-input';
import { Label } from '@ui/primitives/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@ui/primitives/select';
import { Slider } from '@ui/primitives/slider';
import { SwatchPicker } from '@ui/primitives/swatch-picker';
import { Textarea } from '@ui/primitives/textarea';
import { Toggle } from '@ui/primitives/toggle';
import { useTranslations } from 'next-intl';
import type { EditorTextPropertiesProps } from '@/features/studio/props/editor-text-properties.props';

const FONT_OPTIONS = [
  // Shipped with both the preview and the renderer.
  ...new Set(
    Object.values(FONT_FAMILY_METADATA).map(({ cssFamily }) => cssFamily),
  ),
  'Arial',
  'Helvetica',
  'Georgia',
  'Times New Roman',
  'Courier New',
  'Verdana',
  'Impact',
  'Comic Sans MS',
];

const PRESET_COLORS = [
  '#ffffff',
  '#000000',
  '#ff0000',
  '#00ff00',
  '#0000ff',
  '#ffff00',
  '#ff00ff',
  '#00ffff',
  '#ff6600',
  '#9933ff',
];

function EditorTextProperties({
  selectedTextClip,
  onUpdateTextOverlay,
  isReadOnly = false,
}: EditorTextPropertiesProps) {
  const translate = useTranslations('pages.studioEditorPanels.textProperties');

  const overlay = selectedTextClip.textOverlay;
  if (!overlay) return null;

  return (
    <div className="border-t border-border p-3 space-y-3">
      <h4 className="text-xs font-semibold text-muted-foreground uppercase">
        {translate('properties')}
      </h4>

      <div>
        <span className="text-xs text-muted-foreground block mb-1">
          {translate('text')}
        </span>
        <Textarea
          value={overlay.text}
          onChange={(e) => onUpdateTextOverlay({ text: e.target.value })}
          isDisabled={isReadOnly}
          className="px-2 py-1 resize-none"
          rows={2}
        />
      </div>

      <div>
        <span className="text-xs text-muted-foreground block mb-1">
          {translate('font')}
        </span>
        <Select
          disabled={isReadOnly}
          value={overlay.fontFamily || 'Arial'}
          onValueChange={(value) => onUpdateTextOverlay({ fontFamily: value })}
        >
          <SelectTrigger>
            <SelectValue placeholder={translate('selectAFont')} />
          </SelectTrigger>
          <SelectContent>
            {FONT_OPTIONS.map((font) => (
              <SelectItem key={font} value={font}>
                {font}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="flex flex-col gap-1.5">
        <Label className="text-xs text-muted-foreground font-normal">
          {translate('size', { size: overlay.fontSize })}
        </Label>
        <Slider
          disabled={isReadOnly}
          min={12}
          max={240}
          step={1}
          value={[overlay.fontSize]}
          onValueChange={([fontSize]) => onUpdateTextOverlay({ fontSize })}
        />
      </div>

      <div>
        <span className="text-xs text-muted-foreground block mb-1">
          {translate('weight')}
        </span>
        <Select
          disabled={isReadOnly}
          value={String(overlay.fontWeight || 700)}
          onValueChange={(value) =>
            onUpdateTextOverlay({ fontWeight: Number(value) })
          }
        >
          <SelectTrigger>
            <SelectValue placeholder={translate('selectAFontWeight')} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="300">{translate('light')}</SelectItem>
            <SelectItem value="400">{translate('regular')}</SelectItem>
            <SelectItem value="600">{translate('semiBold')}</SelectItem>
            <SelectItem value="700">{translate('bold')}</SelectItem>
            <SelectItem value="900">{translate('black')}</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <div>
        <span className="text-xs text-muted-foreground block mb-1">
          {translate('color')}
        </span>
        <div className="flex flex-wrap gap-1">
          <SwatchPicker
            aria-label={translate('color')}
            className="gap-1"
            colors={PRESET_COLORS.map((color) => ({
              label: `Set color ${color}`,
              tooltip: color,
              value: color,
            }))}
            isDisabled={isReadOnly}
            onChange={(color) => onUpdateTextOverlay({ color })}
            shape="rounded"
            size="xl"
            value={overlay.color}
          />
          <ColorInput
            disabled={isReadOnly}
            value={overlay.color}
            onChange={(e) => onUpdateTextOverlay({ color: e.target.value })}
            className="size-6 rounded border-border-strong p-0"
            title={translate('customColor')}
          />
        </div>
      </div>

      {/* Background color */}
      <div>
        <span className="text-xs text-muted-foreground block mb-1">
          {translate('background')}
        </span>
        <div className="flex items-center gap-2">
          <ColorInput
            disabled={isReadOnly}
            value={
              overlay.backgroundColor === 'transparent'
                ? '#000000'
                : overlay.backgroundColor || '#000000'
            }
            onChange={(e) =>
              onUpdateTextOverlay({ backgroundColor: e.target.value })
            }
            className="h-6 w-8 rounded border-border-strong p-0"
          />
          <Toggle
            disabled={isReadOnly}
            onPressedChange={() =>
              onUpdateTextOverlay({ backgroundColor: 'transparent' })
            }
            pressed={overlay.backgroundColor === 'transparent'}
            size="sm"
            variant="outline"
          >
            {translate('none')}
          </Toggle>
        </div>
      </div>

      {/* Position X */}
      <div className="flex flex-col gap-1.5">
        <Label className="text-xs text-muted-foreground font-normal">
          {translate('xPosition', { value: overlay.position.x })}
        </Label>
        <Slider
          disabled={isReadOnly}
          min={0}
          max={100}
          step={1}
          value={[overlay.position.x]}
          onValueChange={([x]) =>
            onUpdateTextOverlay({
              position: { x, y: overlay.position?.y ?? 50 },
            })
          }
        />
      </div>

      {/* Position Y */}
      <div className="flex flex-col gap-1.5">
        <Label className="text-xs text-muted-foreground font-normal">
          {translate('yPosition', { value: overlay.position.y })}
        </Label>
        <Slider
          disabled={isReadOnly}
          min={0}
          max={100}
          step={1}
          value={[overlay.position.y]}
          onValueChange={([y]) =>
            onUpdateTextOverlay({
              position: { x: overlay.position?.x ?? 50, y },
            })
          }
        />
      </div>
    </div>
  );
}

export default EditorTextProperties;
