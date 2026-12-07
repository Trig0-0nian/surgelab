# What changed in version 3.1 (phones and polish)

- **Full-screen map** button (on Android it also hides the browser bars). Turn the phone sideways for the biggest map.
- **Android fixes:** the header menu no longer overlaps the logo (it scrolls sideways); the map goes edge to edge; bigger touch buttons; drawing a storm path with a finger works even where the hint banner sits; a tapped reading hides by itself after a few seconds.
- **Install app** button appears on Android Chrome; **Share** opens the phone's share sheet.
- **Smoother:** the wind streaks thin out automatically if a device can't keep 60 frames per second; phones use at most 3 workers in forecast mode; the opening animation draws its sea line about 30 times more cheaply.
- **Nicer motion:** the map cross-fades between "water now" and "highest water"; result numbers roll up; sections fade in as you scroll; a pulsing "Computing live" sign while the model runs; softer shadows and a gradient progress bar.
- **Safer:** if a run fails, the page says so and the Run button comes back instead of hanging.
- Tested on an emulated Pixel 7 with touch: 60 frames per second during playback, nothing wider than the screen, no errors.

# What changed in version 3

## New
- **Smooth replay** at the screen's frame rate (15-minute frames, interpolated), with the **cyclone's wind drawn as moving streaks** from the same formula that drives the model.
- **Real local time** in the replay clock (for example, the 1991 cyclone came ashore at about 1 am).
- **Cross-section** under the map: sea floor, land, the water now and the highest water, animated. Drag your own line with the section tool.
- **3D view** of the coast and the flood (WebGL, drag to turn, pinch or scroll to zoom).
- **Draw a storm:** drag a path from the sea onto land and a cyclone follows it. Saved in the share link.
- **Pins:** click the map to chart the water level at up to three points of your own. Click the chart to jump to that moment.
- **Human-scale depths** in the map readout ("over the head of most adults").
- **Fourteen experiments** in four groups, each with a difference map, a before-and-after table and an explanation of the physics. New: wind only, pressure only, 40 m deep shelf, winds 10% stronger, half speed, landfall moved 40 km either way, no Earth rotation.
- **Forecast mode:** 12 versions of the storm in parallel workers; maps of the chance of deep flooding and the worst case; town table.
- **Classroom page** (`teach.html`): nine activities with one-click set-ups, questions and teacher answers, printable.
- **Save as a video** (WebM) and a better saved image with a legend.
- **Works offline** once loaded, and can be installed as an app.
- **Keyboard:** Space, arrow keys, M, Esc.
- Click a storm in the replay table to replay it.

## Faster
- The solver is about 40% faster with identical results (Bengal: 8.9 s to 5.2 s; second order: 20 s to 13 s).

## Fixed
- Town labels no longer overlap on the map (Hiron Point and Kuakata, Sandwip and Chattogram).
- The "right side / left side" labels in the hemisphere diagram no longer collide.
- The method page's side menu now keeps the page margin.
- A worker that loads slowly no longer drops back to the main thread after 4 seconds.
- LICENSE named a file that does not exist; science notes pointed to an old path.
- Social preview image uses a full address so it shows on Devpost, WhatsApp and Facebook.

## Tests
- 10 exact-solution tests and 19 whole-model checks (up from 12), including the map's wind, the experiment switches and hand-drawn tracks.
