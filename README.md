<div align="center">

<img src="public/icon.svg" width="72" alt="" />

# 3D Open Builder

**Free, open-source 3D modelling for 3D printing, right in your browser.**<br />
Nothing to install, no account, and your files never leave your computer.

### [**▶&nbsp; Open 3D Open Builder**](https://covrig.github.io/3d-open-builder/)

[![Test and deploy](https://github.com/covrig/3d-open-builder/actions/workflows/deploy.yml/badge.svg)](https://github.com/covrig/3d-open-builder/actions/workflows/deploy.yml)
[![Licence: MIT](https://img.shields.io/badge/licence-MIT-2fb3a1)](LICENSE)
[![Runs in Chrome, Edge, Firefox](https://img.shields.io/badge/runs%20in-Chrome%20%C2%B7%20Edge%20%C2%B7%20Firefox-2fb3a1)](https://covrig.github.io/3d-open-builder/)

<a href="https://covrig.github.io/3d-open-builder/"><img src="docs/3dopenbuilder.png" width="820" alt="3D Open Builder: a torus on the build plate with the toolbar, move handles and side panel" /></a>

</div>

## Features

- **Shapes and threads:** basic shapes with their measurements set before they are added, plus bolts, nuts and threads (also for cutting threaded holes) in metric and imperial sizes.
- **Combine and edit:** merge, subtract and intersect, split, mirror and rotate in quarter turns, pattern, extrude down to the plate, shell, edge bevel and rounding, soften (rounding all the outer edges, straight or round, in one go, hollow boxes too), texture (bumps, dots, hexagons or ribs over flat faces and cylinder walls, raised or cut in, made to print without support), braces, and raised or cut-in text. Groups work with move, mirror, split, extrude and pattern.
- **Place precisely:** move, rotate and size handles with snapping, put on the plate, lay flat, align, distribute and pack, and a reference picture to trace over.
- **Measure and look inside:** distance, angle and circle measuring that snaps to corners, edges, edge middles and the lines where objects overlap (click a distance or diameter and type the size you want to resize the object, or to set the gap between two objects); a section view that cuts the view open, with measuring on the cut.
- **Ready to print:** print check with automatic repair (it never alters a model that is already sound), overhangs shown in colour, best print orientation, and export to 3MF (with colours) or STL under a name you choose. Imports 3MF, STL and OBJ.
- **See it your way:** X-ray, wireframe, edges (with faint lines where objects overlap) and shadows, rulers, a view cube, hide objects you don't need right now, and light or dark themes.
- **Any device:** mouse, trackpad or touch, with Home, Select several and Delete buttons on touch screens; on desktop, optional single-key shortcuts and a Repeat button (key R) for the last tool, measurement, arrange command, section or check.
- **Safe to use:** 100 undo steps, autosave/save, and saving the whole drawing to a project file you can open again.

## Private by design

Everything runs on your own device: no uploads, no tracking, no cookies, no
accounts. Your drawing and settings are kept in your browser's own storage so
they are there next time. The full statement is in the app under Menu → Privacy.

## What's where

What each folder and file in this repository is for: [what_is_here.md](public/licenses/what_is_here.md).

## Licence

MIT — see [LICENSE](LICENSE). The bundled libraries and fonts keep their own
licences: see [third_party_notices.md](public/licenses/third_party_notices.md).

## Run it locally

See [run_it_locally.md](public/licenses/run_it_locally.md).

## Demos

### A box that closes with screws

Build a hollow box with posts, cut threaded holes into the posts and screw holes into the lid, add bolts, and check the result with a section view.

<video src="docs/demos/box-with-lid.mp4" controls muted loop playsinline width="820"></video>

### Bolts, nuts and threads

Choose a bolt head and drive, set an allowance so a printed bolt fits a metal nut, add a nut with clearance, and see the thread fit in a section.

<video src="docs/demos/bolts-and-threads.mp4" controls muted loop playsinline width="820"></video>

### Measure and section

Measure a diameter, an angle and a distance (snapping to corners and edges), type a new size to resize the object, and cut the model open to look inside.

<video src="docs/demos/measure-and-section.mp4" controls muted loop playsinline width="820"></video>

### An OPEN sign with texture

Make a sign with hanging holes and raised text, then add a hexagon texture around the letters, made to print without support.

<video src="docs/demos/textures-and-text.mp4" controls muted loop playsinline width="820"></video>




