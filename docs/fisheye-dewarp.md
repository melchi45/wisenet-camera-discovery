# Fisheye dewarp

A fisheye camera sees a whole room in one round picture. **Dewarp** turns that picture into the
flat views people are used to: one or more normal camera views, a panorama strip, or the lens drawn
on a bowl. In the installer window this is in the video's right-click menu, under **Dewarp**, with ten
layouts.

This page shows each layout as captured from a real camera and explains what it is for and how to
use it. The specification is window-ui SRS FR-6.14 ([docs/window-ui/SRS.md](window-ui/SRS.md)); the
drawing itself is done by the player package `@melchi45/rtsp-over-websocket` (`FisheyeDewarpView`).

All screenshots: XNF-A8014R (185° stereographic lens), live stream, release v1.3.5 extension in Edge,
connected over HTTPS with **Bypass Untrusted Certificate (Native Host)**.
People who were in the camera's view have been painted out of the images.

## Which cameras get it

* The Dewarp group appears **only for fisheye cameras**: those whose `attributes.cgi` reports
  `Image/Support/FisheyeLens`. For every other camera the group is not in the menu at all.
* When a fisheye camera connects, the device summary card shows a **Fisheye** chip, and the Video tab
  shows the lens, for example:

  ```text
  Fisheye: XNF-A8014R · 185° stereographic · ceiling   Right-click the video → Dewarp
  ```

* **Lens (field of view and projection).** SUNAPI does not report them, so they come from a table of
  verified models in `src/shared-v2/modules/fisheyeLens.ts`. Today only **XNF-A8014R** (185°,
  stereographic) is in it. Any other fisheye model uses the player's default lens (170°, equidistant)
  and is shown as **unverified**: the layouts still work, but straight lines near the edge of a view
  may bend.
* **Mount (ceiling, wall or ground)** comes from the camera's own `CameraPosition` setting
  (`image.cgi?msubmenu=fisheyelens`). It decides which way is "up" in every view. If the setting
  doesn't match how the camera is really installed, the views come out upside down; see
  [Known limitations](#known-limitations).

## Opening the Dewarp menu

1. Connect to the camera and press **Play** (Live or Playback).
2. Right-click the video. The player menu opens.
3. Click **Dewarp**. It expands in place and lists the ten layouts; the active one has a check mark.
4. Click a layout. It applies at once.

![Player right-click menu with the Dewarp group expanded](images/fisheye/menu.jpg)

The layout stays until you pick another one, reconnect, or turn SUNAPI off. **Original** turns
dewarping off.

## Using the dewarped views

The same mouse controls work in every layout:

| Action | What it does |
|---|---|
| **Drag** in a view | Pan and tilt that view (and select it) |
| **Drag** in a panorama | Shift the panorama left or right |
| **Drag** on the round original (1O + 3R, 1O + 8R, 4R) | Aim the selected view at that spot |
| **Drag** on the bowl (Hemisphere) | Orbit around the bowl |
| **Mouse wheel** | Zoom the view under the pointer (field of view 20–120°), or move closer/further in Hemisphere |
| **Double-click** | Reset the layout to its starting views |

In layouts with several views (Quad, 1O + 3R, 1O + 8R, 4R) the **selected view has a blue frame**, and
the part of the original it shows is outlined in blue on the round picture.

While a dewarp layout is on, the wheel and double-click act on the dewarped picture only: the player's
own digital zoom and double-click fullscreen don't respond. Use the menu's **FullScreen** to go
fullscreen.

## The ten layouts

### Original

The camera's picture as it is: the full fisheye circle. Use it to see the whole area at once and to
check the camera itself (focus, what it covers). Picking **Original** turns dewarping off.

![Original: the full fisheye circle](images/fisheye/dewarp-off.jpg)

### Dewarp

One flat view, like a normal camera pointed at one spot. Drag to look around, wheel to zoom.
Use it to follow one area (a door, a desk) in detail.

![Dewarp: one flat pan/tilt view](images/fisheye/dewarp-single.jpg)

### Panorama

The whole 360° around the camera unrolled into one strip (180° for a wall mount). Drag left/right to
choose where the strip starts. Use it to watch the whole room as a single wide picture.

![Panorama: a 360° strip](images/fisheye/dewarp-panorama.jpg)

### Double Panorama

The 360° split into two 180° halves stacked on top of each other. Each half is less squeezed than the
single Panorama, so details stay larger. Drag to shift both halves.

![Double Panorama: two 180° halves](images/fisheye/dewarp-double-panorama.jpg)

### Quad

Four flat views in a 2×2 grid, pointing 90° apart, so together they cover all four sides. Click or drag
a view to select it (blue frame) and aim it independently.

![Quad: four views 90° apart](images/fisheye/dewarp-quad.jpg)

### Rotate

One flat view that pans around by itself (about 12° per second), like a patrol. Use it to sweep the
whole area with one normal-looking view.

![Rotate: one view that pans by itself](images/fisheye/dewarp-rotate.jpg)

### Hemisphere

The fisheye picture drawn on a 3D bowl. Drag to orbit around it, wheel to move closer or further. Use
it to understand the space and where things are relative to the camera.

![Hemisphere: the picture on a 3D bowl](images/fisheye/dewarp-hemisphere.jpg)

### 1O + 3R

The original circle plus three flat views, in a 2×2 grid. The selected view's area is outlined in blue
on the original; drag on the original to aim it. Use it to keep the overview while following three
spots.

![1O + 3R: original plus three views](images/fisheye/dewarp-1o3r.jpg)

### 1O + 8R

The original in the middle of a 3×3 grid with eight flat views around it, 45° apart, so the views
cover the whole circle. Use it for an overview of every direction at once.

![1O + 8R: original in the middle, eight views around it](images/fisheye/dewarp-1o8r.jpg)

### 4R

Four flat views in a 2×2 grid with a small original inset in the middle. Like Quad, but with the
overview kept on top, and the selected view outlined on it.

![4R: four views with the original inset](images/fisheye/dewarp-4r.jpg)

## Image circle check

The first time a layout other than Original is picked, the page measures the fisheye circle on one
frame. Dewarping assumes the circle is centered and fills the short side of the frame. If the frame is
not square, the center is off by more than 2%, or the radius differs from half the frame by more than
5%, the Video tab's Fisheye line shows a warning with the reason. Dewarping keeps running; the warning
explains why straight lines may look bent. A cropped or zoomed stream profile is the usual cause.

## Known limitations

* **Mount must match the installation.** The test camera above reports `CameraPosition` = Ceiling,
  but in the captures it faces up (the ceiling lights are in the picture), so the dewarped views are
  upside down: see the mirrored-looking text on the monitors in Double Panorama. Set the camera's
  fisheye mount (camera web page) to match how it is really installed, then reconnect.
* **Only verified lenses are exact.** Models other than XNF-A8014R use the default 170° equidistant
  lens until their field of view and projection are confirmed and added to `fisheyeLens.ts` (see the
  rules in `MEMORY.md` before adding one).
* **Needs a player bundle with the Dewarp menu.** With an older `@melchi45/rtsp-over-websocket`
  bundle, the Fisheye line says so and the menu has no Dewarp group.

## See also

* [docs/window-ui/SRS.md](window-ui/SRS.md) FR-6.14 (behavior), [docs/window-ui/DESIGN.md](window-ui/DESIGN.md),
  [docs/window-ui/TC.md](window-ui/TC.md) (tests)
* `src/shared-v2/modules/fisheyeDewarp.ts` (page side: detection, lens, reset) and
  `src/shared-v2/modules/fisheyeLens.ts` (verified lens table)
* `@melchi45/rtsp-over-websocket` `docs/player/08-util.md` → `fisheyeDewarp.ts` / `FisheyeDewarpView`
  (layouts, math, interaction)
