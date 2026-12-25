# ITER-Grade 3D Tokamak Nuclear Fusion Reactor

Interactive WebGL / Three.js scientific model of an ITER-class D–T Tokamak Nuclear Fusion Reactor built to run smoothly on both **laptop/desktop** and **mobile** browsers.

- **Concept & Idea:** Harsh
- **Engineering & Build:** Abhishek

## Live Demo
https://coder0010-cmd.github.io/tokamak-fusion-reactor/

## Architecture (9 Subsystems — Inside to Outside)
1. **Central Solenoid (CS)** — 6 stacked machined dark copper superconducting modules (`E = -dΦ/dt`).
2. **Plasma Core & Helical Field Lines** — Full 360° single-null D-shaped plasma (`#E0F2FE` X-ray core → `#D946EF` Balmer-alpha edge) with lower X-point, separatrix exhaust legs, helical ion swarm, escaping 14.1 MeV neutron bursts, and toggleable `B_T`, `B_P`, and `B_net` field curves.
3. **First Wall & Tritium Breeding Blanket** — Modular matte tungsten/beryllium armor tiles across a clear dark vacuum gap (`⁶Li + ¹n → ⁴He + ³H`).
4. **Divertor** — 54 dark matte tungsten W-shaped cassettes beneath the X-point with faint localized thermal glow at the two strike points.
5. **Double-Walled Vacuum Vessel** — Satin stainless-steel torus with Equatorial/Upper diagnostic ports and live-rotating cutaway end-caps exposing the cooling cavity & septum ribs.
6. **Toroidal Field (TF) Coils** — 18 constant-tension Princeton D-shaped gunmetal titanium coils with copper/gold cryogenic busbars & inter-coil braces.
7. **Poloidal Field (PF) Coils** — 6 staggered external superconducting rings with copper/NbTi cable-in-conduit cut caps.
8. **Neutral Beam Injector (NBI)** — Tangential accelerator duct aligned cleanly into Equatorial Port #15 (`310°`) firing neutral Deuterium into the plasma core.
9. **Cryostat** — Toggleable frosted-glass outer chamber with thin cyan wireframe structural ribs and domed top lid.

## Local Development
```bash
npm install
npm run dev
npm run build
```
