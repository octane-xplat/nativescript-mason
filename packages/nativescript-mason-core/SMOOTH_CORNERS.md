# Built-in smooth corners

Mason's Rust core generates the outline. The iOS, Android and WinUI box painters
consume the same absolute move, line, cubic, circular-arc and close commands.
No geometry package, registration step, extra child view or framework renderer
is required. The existing JavaScript implementation remains the browser reference;
this feature adds no browser WebAssembly requirement.

```ts
import { View, setSmoothCorners } from '@octane-xplat/nativescript-mason-core';

const card = new View();
setSmoothCorners(card, 24); // continuous, in device-independent pixels
setSmoothCorners(card, {
  topLeft: { radius: 24, curve: 'squircle', smoothing: 0.6 },
  topRight: { radius: 24, curve: 'superellipse', exponent: 4 },
  bottomRight: { radius: 16, curve: 'clothoid' },
  bottomLeft: 8,
});
setSmoothCorners(card, null); // restore authored CSS border radii/corner shapes
```

A number or `{ radius, ...options }` applies to every corner. A per-corner
object defaults omitted corners to zero. Defaults are `curve: 'continuous'`,
`smoothing: 0.65`, `exponent: 4`, `preserveSmoothing: true`. Curves are
`continuous`, `squircle`, `superellipse`, `clothoid`, and `arc`. Radius must be
finite and nonnegative, smoothing must be in `[0,1]`, and exponent must be finite
and at least 2. On iOS and Android, radii must fit a float after device scaling.
Invalid updates fail before replacing the current settings.

Continuous is the fixed Rosenfeld/Apple reference curve. Squircle uses smoothing
and preserveSmoothing, including capsule and constrained-size blending.
Superellipse uses exponent; clothoid uses smoothing. The other settings do not
change those families, matching the browser reference. Rust distributes the edge
budget between competing corners and fits oversized radii. Zero dimensions produce
a closed, zero-area outline. Native borders inset each corner conservatively by
the larger adjacent inset, retaining its curve family.

The setting shapes the existing background and style-painted borders. Authored
CSS radii remain stored while smooth corners are active. Normal layout and size
changes refresh the outline; clearing restores the current CSS values. The helper
accepts Mason View/Scroll wrappers. Native iOS and Android clients can call
`style.setSmoothCorners(values)` with an array or `null`. On Windows, call
`NativeScript.Mason.View.SetSmoothCorners(values: string): boolean` on the inner
Mason panel, including for a Scroll. Pass the 20 numbers as comma-separated
decimal text in DIPs or an empty string to clear. Each native method returns
`false` for an invalid update and keeps the previous configuration. Values are
TL, TR, BR, BL, each containing `[radius, curveId, smoothing, exponent,
preserveSmoothing]`, with curve IDs 0–4 in the order listed above and preserve 0/1.

Visible overflow leaves descendants unmasked. On iOS and Android, hidden
overflow uses the outline through Mason's clip owner, composed with CSS
masks and clip-paths. Native hit testing rejects clipped points. The existing
sibling or parent shadow owner keeps outset CSS shadows outside the content
clip. Android elevation still uses the platform's separate outline mechanism.

On WinUI, the setting shapes backgrounds, style-painted borders and CSS box
shadows through the existing Direct2D and Composition painters. Both axes must
clip for Mason's overflow clip to use the outline. A single clipped axis keeps
the existing straight clip, and ScrollViewer owns its viewport clip. Mason's
point and event routing consults the smooth overflow path where Mason installs
it. Windows retains its existing decoration ownership, so a whole-element
overflow clip also clips any outset shadow attached to that element. Windows
uses size-specific surfaces for smooth paint. Border images, custom XAML
brushes and system focus adorners retain their own paint paths.

## Desktop integration

Windows requires a matching rebuilt `NativeScript.Mason.dll` and
`NativeScript.Mason.winmd` together with the updated JavaScript helper. Build
the x64 Rust archive and header with
`pnpm exec nx run nativescript-mason-core:build.native.desktop` on macOS, then
run `pnpm exec nx run nativescript-mason-core:verify.host.windows` with the
Windows SDK and MSVC on Windows. The core consumer workflow uses the
`@nativescript/windows@0.1.0-alpha.144` preview and targets x64. The archive
build currently covers x64 Windows. ARM64 needs its own archive, component
and runtime verification. See [the Windows consumer workflow](../../tools/mason-core/consumer/windows/README.md).

AppKit and GTK clients can call the existing
`mason_smooth_corners_path(width, height, corners, corners_len, output, output_len)`
from `mason_native.h` and the matching `mason-c` archive. Use the same 20-double
corner configuration and consistent units for the radii and box dimensions.
Pass `NULL, 0` for the output to get the required number of doubles. Allocate
that many doubles and call again. A short buffer is never partially written.
A return of zero means invalid input.

Each command occupies eight doubles. The opcode comes first, followed by
the operands below. Unused slots are zero.

| Opcode | Path command | Operands |
| --- | --- | --- |
| 0 | Move | `x, y` |
| 1 | Line | `x, y` |
| 2 | Cubic | `x1, y1, x2, y2, x, y` |
| 3 | Circular arc | `cx, cy, radius, startDegrees, sweepDegrees, x, y` |
| 4 | Close | |

Commands are absolute in local y-down coordinates with clockwise degrees.
Translate them to the target box origin and adapt the coordinate direction
for the host painter. Shadow and elevation consumers can request the same
outline for their own bounds and adjusted radii. The ABI supplies geometry
and the host owns paint, clipping, hit testing and native shadow policy.

Xplat's AppKit and GTK pins at `0cdc3c80` predate this symbol. Re-pin the
matching header, archive and build metadata, then rebuild the native facade.
On AppKit, feed the generated outline into the existing Core Animation box
and shadow painters and apply a descendant clip only for authored overflow.
On GTK, expose the commands in the GObject facade, regenerate the GIR and
typelib, then feed the outline into the snapshot painter. A direct
`Gsk.PathBuilder` / snapshot path clip needs GTK and GI bindings with the
path APIs introduced in GTK 4.14. Snapshot clipping and event picking are
separate on GTK. Mason's desktop artifact target currently produces arm64
macOS and x86_64 Linux archives, alongside x64 Windows. Intel AppKit and
arm64 GTK require target-specific `mason-c` archives.

## Focus-ring paint with CSS box-shadow

Starting in beta.14, both mobile renderers paint the first outset shadow in a
comma-separated list on top. A zero-offset, zero-blur shadow with positive
spread follows the smooth outline and paints a ring outside the border box.
Use an explicit color. The same surface can keep a style-painted border and
clip its descendants with `overflow: hidden`.

```css
.surface {
  overflow: hidden;
  border: 2px dashed #617080;
  box-shadow: 0 4px 6px rgba(0, 0, 0, 0.24);
}

.surface.keyboard-focused {
  box-shadow: 0 0 0 3px #3b82f6, 0 4px 6px rgba(0, 0, 0, 0.24);
}
```

The focus owner toggles the class or writes the complete `style.boxShadow`
value. To clear only the ring, restore the base declaration. `none` clears
the entire list. `setSmoothCorners(host, null)` restores the authored corner
geometry while keeping any active shadow declaration. Preserve the scroll
host's existing overflow mode when applying this to a scroll viewport.

On Android, the parent Mason host draws the child host's outset shadows. A
surface directly under a foreign native parent needs a Mason parent to use
that paint path. Clipping by ancestors still applies. CSS masks and
`clip-path` can also constrain shadow paint.

## Qualification and boundaries

- Rust: 1,200 pinned browser-reference command fixtures, plus validation and C
  buffer-ownership tests. Regenerate with
  `bun tools/smooth-corners/reference.ts FRAMEWORK_CHECKOUT LISSE_0_7_3_CORE_SOURCE`.
- Android: native instrumentation covers update, resize, reset, clip ownership,
  synthetic touch rejection and detach. The focus-ring probe records border and
  clip paths plus software and RenderNode shadow submission order.
  Synthetic MotionEvents and native handler
  calls do not establish real OS-input behavior or pixel parity. An isolated
  NativeScript Android consumer also verifies mixed settings, update and reset
  through the native `getStyle()` bridge on the existing API 35 emulator.
- iOS: simulator/device engine archives and simulator Swift/Objective-C hosts
  compile and link. Four native corner tests pass on the iPhone 18 Pro simulator,
  including the border, content clip and sibling shadow layers during focus-ring
  apply, update, resize and clear. The three earlier native corner tests passed on an iPhone 13 Pro Max
  running iOS 27.0.1, including same-size clipping updates, resize, reset, mask
  ownership and disposal. The complete core suite passes 36/38 tests: the scroll
  cancellation/momentum and suspension/overscroll tests fail on that device.
  These tests do not enable smooth corners; their failures remain unresolved.
  The corner probes establish path and paint behavior. OS focus input and pixel
  parity require separate qualification.
- UIKit material effect roots reject this setting: their native effect surface
  needs its own adapter. Text/widgets/foreign controls, Android physical devices, shadow
  raster quality, border-image combinations and complex filters remain unqualified.
- Windows transport and desktop C ABI have focused tests. WinUI build and
  runtime verification need a Windows host. The TypeScript helper throws for
  hosts without a compatible surface method. AppKit and GTK painter integration
  belongs in Xplat.

Run native builds under a `goddard-agent resource` reservation. The maintained
Android corner runner only reuses `elegant-fir-probe`, never creates devices:
`node tools/smooth-corners/run-android.mjs` (`--all` includes existing core tests).
iOS tests use `MASON_CORE_IOS_DEVICE=776C9DF1-2853-4636-93E4-EF125CF9B24C node
tools/mason-core/run-ios-tests.mjs --smooth-corners`. The build prerequisites are
`build-native.mjs ios`, `build-android-jni.mjs`, and each platform's
`build-*-host.mjs --tests` under `tools/mason-core`.

For a connected physical iPhone, build the device engine first and set
`MASON_CORE_IOS_DEVICE` to its UDID and `MASON_CORE_IOS_SIGNING_TEAM` to a local
development team when running `build-ios-host.mjs --device --tests`. Set
`MASON_CORE_IOS_PROVISIONING_UPDATES=1` only when automatic provisioning is needed.
Run `MASON_CORE_IOS_DEVICE=UDID node tools/mason-core/run-ios-tests.mjs --device
--smooth-corners` under a separate device reservation. The generated project uses
a minimal scene-based app host with dedicated bundle identifiers; the source demo
project is unchanged. Omit `--smooth-corners` to run the complete core suite.

Adapted algorithms and reference code retain the MIT notices in
`LICENSE-LISSE`, included in native outputs and packages.
