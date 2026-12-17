# Composing with the nine scenes

`init` copies these TSX files to `src/scenes/`. Choose only the ones that fit the approved shot list. Each is a named export with inline props. For a single-file composition paste the functions into `VisualComposition.tsx`, merge the React and Remotion imports, keep the named `VisualComposition` export and carry the notice for `Iris` with copies. No remote assets or extra packages are needed.

## Bind the brand

Put the approved `script.json` brand values in `src/` as a literal named `kit`. This lets validation check the actual hex values, font names and asset paths. Use the same literal for every scene. Map the roles once, changing the role names here if the owner's kit uses different ones.

```tsx
function color(role: string) {
  const match = kit.colors.find((entry) => entry.role === role);
  if (!match) throw new Error(`Missing brand color for ${role}`);
  return match.hex;
}

const brand = {
  background: color('background'),
  text: color('text'),
  accent: color('accent'),
  font: kit.fonts.join(', '),
  logo: kit.logo,
};
```

Use a contrasting approved variant of the logo for the ground. Load the font locally before measuring words. A file path like `public/brand/logo.svg` is resolved through `staticFile` by the scene. The camera and transitions inherit the artwork and type of their children. They draw no substitute assets.

## Pick a shot

| Component | Props alongside the brand | When it earns the time |
| --- | --- | --- |
| `LineLift` | `lead`, `answer` | A short setup and a second line that changes its meaning. The lead is present on frame zero. The answer rises behind a mask. |
| `Revision` | `before`, `after` | An edit the viewer needs to see. A stroke cancels the old word as the correction springs in. Skip this if the old wording could mislead. |
| `ProductFocus` | `src`, `aspect`, `x`, `y`, optional `zoom` | Guide the pointer to a real control. Use a clean capture without a baked-in cursor. Divide original width by height for aspect. Measure x and y on the original capture. |
| `PushIn` | `children`, `x`, `y`, optional `zoom`. No brand prop. | Anchor a detail in full-bleed footage or art. A zoom of 1.14 enlarges it by 14%. Keep captions outside this wrapper. |
| `MeasureArc` | `percent` from 0 to 100 | Trace one sourced share while the exact number stays fixed. Include the denominator or context in the adjoining shot. |
| `LogoLock` | Only `brand` | Use the real mark for a tight opening hit or the closing card. Let the ring clear before the final hold. |
| `WhipPan` | `from`, `to`, optional `direction` of left or right | Carry horizontal movement between surfaces. Direction describes the artwork's travel. |
| `Iris` | `from`, `to`, `x`, `y` | Open through a circular detail or a pointer contact, with an accent rim. |
| `RuleWipe` | `from`, `to` | Continue an underline or slanted edge up the frame in the same accent. |

Use 0–1 for coordinates, measured from the top left. Give a shot at least a second for its entrance, then budget reading time. Use short phrases for the lift and one word per side for the correction. Check the actual font, especially wide capitals and descenders. Check all three crops independently. Reduce zoom or reframe if a control, pointer or required label hits a crop. Keep essential type within 8% margins and above the bottom 20% on portrait.

## Keep the clock continuous

Wrap each transition and camera move in a `Sequence` lasting at least two frames. They use that local duration. Pass two opaque full-frame React elements to each transition. For a cut at frame 60, this example uses frames 53–66 to go from a settled title to a product detail. Use the approved words and the real dimensions and coordinates of the capture.

```tsx
const title = <LineLift brand={brand} lead={lead} answer={answer} />;
const detail = (
  <ProductFocus brand={brand} src={capture} aspect={1440 / 900}
    x={0.42} y={0.61} zoom={2.2} />
);

return (
  <AbsoluteFill>
    <Sequence durationInFrames={53}>{title}</Sequence>
    <Sequence from={53} durationInFrames={14}>
      <Iris
        brand={brand}
        x={0.42} y={0.61}
        from={<Freeze frame={52}>{title}</Freeze>}
        to={detail}
      />
    </Sequence>
    <Sequence from={67}>
      <Sequence from={-14}>{detail}</Sequence>
    </Sequence>
  </AbsoluteFill>
);
```

Import `AbsoluteFill`, `Freeze` and `Sequence` from `remotion`. The outgoing title is already still here. If the outgoing action continues, use a negative sequence offset to keep its clock running too. Align the iris with the last point of attention on the title. The capture coordinates belong to the incoming image and can differ from the iris centre.
