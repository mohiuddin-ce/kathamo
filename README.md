# Kathamo — Beams, Frames, Columns & Trusses

**Kathamo** (কাঠামো, Bangla for *structure*)

### ▶ [Open the app — mohiuddin-ce.github.io/kathamo](https://mohiuddin-ce.github.io/kathamo/)

No download or sign-in needed: click the link and it runs in your browser (phone or computer). The files below are the app's source code.

A free, open-source structural analysis and design tool that runs entirely in the browser. Build **any 2D structure** (a beam, a column, a portal or multi-storey frame, a truss, a braced or gable frame) with your own supports and loads. It draws the **loads and reactions, axial force (N), shear force (SFD), bending moment (BMD) and deflected shape**, then **designs the members** (RC beams, RC columns, steel / general members) with step-by-step calculations.

Nothing is pre-set: the app opens blank. You add every support, member, section and load yourself, or start from an example or a generator and edit everything.

No installation, no server, no dependencies — just HTML, CSS and plain JavaScript. It works offline and can be hosted for free on GitHub Pages.

> Built for civil engineering students, teachers and practising engineers. Results are for education and preliminary design — always have final designs checked by a qualified engineer.

## Two workspaces

### 1. Beam

A fast, dedicated continuous-beam tool.

- Any length; any number of supports, all user-defined: **pin, roller, fixed, guided (slider)**, and **internal hinges** (Gerber beams)
- Simply supported, cantilever, overhanging, propped, fixed–fixed and continuous beams; determinate **and indeterminate**; mechanisms are detected and explained
- Loads (dead or live): point loads, full/partial UDL, triangular / trapezoidal loads, applied moments, optional self-weight
- Reactions for 1.2D + 1.6L, 1.4D, D + L, D and L (load factors editable)
- SFD, BMD, deflection with values at key points, contraflexure points, live cursor read-out
- RC beam design: flexure (singly / doubly reinforced), shear stirrups, deflection check per span, section drawings, reinforcement layout

### 2. Frame · Column · Truss

A general 2D analysis program built from tables you fill in:

| Table | What you enter |
|---|---|
| **Nodes & supports** | x, y of every joint; support = none, pin, fixed, roller (slides horizontally or vertically) or **custom** (tick any combination of x / y / rotation restraint) |
| **Members** | start and end node, section, **rigid (frame)** or **truss (pin-ended)**, optional hinge at either end, design as auto / beam / column / none |
| **Sections** | **RC rectangle** (b, h, f'c, fy, cover, bar sizes, cracked-stiffness factor) or **general / steel** (E, A, I, S, fy — any material) |
| **Loads** | node forces Fx, Fy and moments; member point loads; member UDL / varying loads acting downward, horizontally or perpendicular to the member; each in a load case **Dead, Live, Wind or Earthquake** |
| **Load combinations** | fully editable list (defaults: 1.4D, 1.2D+1.6L, 1.2D+1.0L+1.0W, 0.9D+1.0W, 1.2D+1.0L+1.0E, 0.9D+1.0E and service D+L, D+L+0.6W); combinations that use an empty load case are skipped |

**Quick generators** (results are ordinary editable models): building frame with any number of bays and storeys; Pratt / Howe / Warren / pitched-roof trusses; single column with axial + lateral load + eccentricity; gable (pitched-roof) frame.

**Results**
- Model drawing with loads, supports and reactions (Rx, Ry, M)
- Axial force (members coloured blue = tension, red = compression), shear, bending moment (tension side) and deflected shape
- Summary (max tension, compression, shear, moment, displacement, degree of indeterminacy)
- Member force table and node displacement / reaction table

**Member design** (envelope of all strength combinations)
- **RC beam**: bottom and top steel (flexure), stirrups (shear), deflection under service combinations, warning when the axial force is significant
- **RC column** (tied): bar count from ρ = 1 % upwards, full **P–M interaction diagram** by strain compatibility, φPn,max, tie spacing, slenderness warning
- **Steel / general member**: AISC 360 LRFD — flexural buckling (E3), tension yield, combined axial + bending (H1-1)
- Cross-section drawings and expandable step-by-step calculations

**Other**: examples, share link, JSON export/import (remembers which workspace), auto-save, Print / Save as PDF, phone/tablet/desktop layouts, light and dark themes.

## Quick start

Open `index.html` in any modern browser (Chrome, Edge, Firefox, Safari). That's it.

To run it from a local web server instead (optional):

```
python -m http.server 8000
```

then open http://localhost:8000.

## Put it on GitHub Pages

1. Create a new repository on GitHub (for example `kathamo`).
2. Upload all files in this folder (keep the `css/`, `js/` and `tests/` folders).
3. In the repository go to **Settings → Pages**, set **Source** to *Deploy from a branch*, choose the `main` branch and `/ (root)` folder, then **Save**.
4. After a minute your app is live at `https://<your-username>.github.io/kathamo/`.
5. Custom domain: the `CNAME` file holds `kathamo.app`. At the domain registrar add four `A` records for `@` (185.199.108.153, 185.199.109.153, 185.199.110.153, 185.199.111.153) and a `CNAME` record `www` → `<your-username>.github.io`, then in **Settings → Pages** enter the custom domain and tick **Enforce HTTPS**.

With git from the command line:

```
git init
git add .
git commit -m "Kathamo"
git branch -M main
git remote add origin https://github.com/<your-username>/kathamo.git
git push -u origin main
```

## How it works

| Part | File | Method |
|---|---|---|
| Beam analysis | `js/solver.js` | Direct stiffness method with ≈240 Euler–Bernoulli elements, consistent nodal loads; hinges get their own rotation DOF; V(x), M(x) by statics from the reactions; rigid-body rank test for stability. |
| Frame / truss analysis | `js/frame.js` | 2D direct stiffness method, 3 DOF per node (u, v, θ). Member end releases by static condensation (truss = both ends released). Exact fixed-end forces for member loads in global or local directions. Internal N, V, M along each member by statics; deflected shape from the end displacements plus double integration of M/EI. Mechanisms are reported. |
| Design | `js/design.js` | ACI 318 RC beam flexure and shear; tied RC column P–M interaction diagram; AISC 360 axial + flexure for steel / general members. |
| Drawing | `js/draw.js`, `js/frame-draw.js` | Hand-written SVG (no chart library). |
| Interface | `js/app.js`, `js/frame-app.js`, `js/main.js` | Beam workspace, frame workspace, and the shell that switches between them. |

### Units and sign conventions

- SI units: length m, force kN, moment kN·m, section dimensions mm, stresses MPa
- Beam inputs: downward loads positive; moments clockwise or anticlockwise chosen per load
- Frame inputs: x → right, y ↑ up; Fx → positive, Fy ↓ positive (downward), M ↻ clockwise positive
- Reactions: Rx → positive, Ry ↑ positive, reaction moments anticlockwise positive
- Axial force: tension positive
- Frame bending moments are drawn on the tension side; in tables, M is positive when the right-hand side of the member is in tension, looking from its start node to its end node (the bottom face for a beam drawn left → right)

### Design assumptions

- Ec = 4700√f'c, Es = 200 GPa, εcu = 0.003, β₁ per ACI
- As,min = max(0.25√f'c / fy, 1.4 / fy)·b·d; Vc = 0.17λ√f'c·b·d, φ = 0.75 for shear
- Columns: φPn,max = 0.65 × 0.80 × P0 (tied); ratio = max(Mu / φMn at Pu, Pu / φPn,max); 1 % ≤ ρ ≤ 8 %
- Analysis uses the gross section times a user-set stiffness factor (ACI suggests ≈ 0.35 for beams and 0.70 for columns when cracking matters)
- Cantilever deflection limits use 2 × overhang as the span

### Limitations

- Linear-elastic, first-order analysis: no P-Δ / moment magnification (a slenderness warning is shown), no pattern live loading, no long-term deflection multiplier
- 2D only; rectangular RC sections (no T-beams yet); no torsion, development/lap length or crack-width checks
- Steel members are checked for in-plane buckling and yielding only (no lateral-torsional buckling, local buckling or connection design)
- BNBC 2020 design provisions follow ACI 318, so results are close, but check clause-by-clause before using them for BNBC design

## Verification

Open `tests/index.html` in a browser. It checks the solvers and design modules against classical textbook results: simply supported, cantilever, fixed–fixed, propped and continuous beams; triangular loads, moments, Gerber beam and guided supports; unstable beams; RC flexure and shear; and, for the frame solver, a beam modelled as a frame (wL²/8, 5wL⁴/384EI), a propped cantilever (3wL/8, 9wL²/128), a portal frame under sway (H/2, Hh/4, Hh³/24EI), truss bar forces by the method of joints, a cantilever column (PL³/3EI), a Gerber beam with a member-end hinge, mechanism detection, column φPn,max and the AISC column curve. **All 73 checks pass.**

## Project structure

```
index.html          main app (both workspaces)
css/style.css       styles (light, dark and print)
js/solver.js        beam analysis engine
js/frame.js         2D frame / truss analysis engine
js/design.js        RC beam, RC column and steel member design
js/draw.js          beam diagrams and drawings (SVG)
js/frame-draw.js    frame / truss drawings and diagrams (SVG)
js/app.js           beam workspace
js/frame-app.js     frame · column · truss workspace
js/main.js          workspace switching, share / export / import
tests/index.html    verification tests
```

## Contributing

Ideas and pull requests are welcome — for example P-Δ analysis, T-beams, BNBC / IS / Eurocode design options, pattern live loading, influence lines, footing design, or a Bangla interface.

## License

MIT — see [LICENSE](LICENSE).
