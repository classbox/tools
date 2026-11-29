# Tornado Lab — Design Specification

**Location:** `c:\classroom-tools\tools\demos\tornado-lab\`  
**Target Audience:** Elementary / Grade 2–5 (classroom projectors, desktops, and tablets/iPads)  
**Units:** Metric (`km/h`, `m`)

---

## 1. Diorama & Town Modes

- **Pre-built Small Town + Farm Outskirts**: A sunny 3D diorama featuring a main street, cross-road, residential yards, a power line run, a tree-lined edge, and a fenced pasture/barn corner.
- **Map Controls**:
  - **Rebuild**: Repairs all damage on the exact same layout so students can compare EF1 vs. EF5 on the same town.
  - **New Town**: Generates a fresh procedural town + farm layout.
  - **Blank Map**: Empty terrain with roads so students can build their own town from scratch.
  - **Undo / Erase**: Remove recently placed or selected assets.

---

## 2. Left Asset Drawer & Placement Rules

### 12 Staple Assets
- **Structures**:
  - **House** — ordinary suburban home (roof peels EF2, upper walls fail EF3–4, leveled EF5)
  - **Mobile Home** — lightweight trailer (shifts EF1, flips/breaks EF2+)
  - **Barn** — classic farm building (loft/roof tears away EF2–3, shatters EF4+)
  - **Storm Shelter** — reinforced concrete safe room (**survives EF5**)
- **Vehicles**:
  - **Car** — slides EF2, lifts and orbits EF3+
  - **Truck** — semi-truck (high-profile trailer tips in crosswinds EF2, tumbles EF4+)
  - **School Bus** — heavy town staple (rolls/tumbles EF3–4, lifts EF5)
- **Farm & Yard**:
  - **Cow** — lifts and orbits EF3+ (with an occasional moo)
  - **Hay Bale** — lightweight wind indicator (rolls and scatters at EF1)
- **Nature & Utilities**:
  - **Oak Tree** — bends and sheds leaves EF1, snaps/uproots EF2–3
  - **Pine Tree** — flexes EF1, snaps EF2–3
  - **Power Pole** — leans, snaps, and shoots electric sparks EF2–3

### Spatial Constraints
- Footprint collision check against existing assets and diorama bounds, plus terrain snapping.
- **Ghost preview** glows **green** when valid and **red** when overlapping or out-of-bounds.
- Soft asset cap per diorama to keep framerates smooth on classroom hardware.
- Quick-rotate (`R` or rotate button) before placing.

---

## 3. Mode Switch (Mouse + Touch Friendly)

Clean top/side mode selector so dragging never conflicts on tablets or projectors:
- **Camera**: Orbit, pan, zoom + camera presets (`Bird's-Eye`, `Street POV`, `Storm Chaser`, `Follow Twister`).
- **Place / Erase**: Tap or click to place the selected asset (with green/red preview) or remove existing items.
- **Draw Path**: Drag mouse or finger on the ground to paint a **red glowing spline** with animated direction chevrons, bounded by a minimum and maximum length in meters (`m`) to prevent racetrack loops, plus a clear/redraw button.

---

## 4. EF 1–5 Scale, Buildup & Multi-Stage Destruction

- **Phase Bar**: `Calm` → `Supercell Forming` → `Funnel Touchdown` → `Tornado Path` → `Aftermath`
- **Atmosphere**: Sky darkens with an eerie greenish storm tint, rotating supercell wall cloud forms overhead, lightning flashes, condensation funnel descends to the path start, and a swirling dust/debris collar kicks up on contact.
- **EF1–EF5 Wind Speeds & Damage**:
  - **EF1 (138–178 km/h)**: Trees bend & shed leaves, hay bales roll/scatter, mobile homes shift, minor roof shingle loss.
  - **EF2 (179–218 km/h)**: Roofs peel off houses & barns, mobile homes flip/break, trees snap/uproot, cars slide, trucks tip, power poles lean & spark.
  - **EF3 (219–266 km/h)**: House upper walls tear away, cars & cows lift into the funnel orbit, school buses roll/tumble, power poles snap with electric arcs.
  - **EF4 (267–322 km/h)**: Houses & barns shatter into orbiting planks/debris, trucks & buses tumble/lift, trees debarked/thrown.
  - **EF5 (>322 km/h)**: Massive wedge tornado, complete structural leveling & huge debris vortex—while the **Storm Shelter** remains standing with a green `Safe Shelter` 3D label.
- **Teaching Controls**: Slow-Mo, Pause, 3D Labels toggle, Clean View (`H`), and procedural Web Audio (scaling wind roar, thunder, wood cracks, power-line zaps, and an occasional cow moo when lifted).

---

## 5. Architecture & Tech

- Built with whatever stack and libraries offer the best performance, visual fidelity, and physics for classroom browsers (e.g., Three.js WebGL with postprocessing, instanced debris/foliage, and responsive 3D physics).
