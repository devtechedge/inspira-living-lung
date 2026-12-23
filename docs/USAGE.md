# Controls and scenarios

INSPIRA is a single-page, client-side specimen viewer. Everything you see is rendered live in the browser; there is no login, backend, or upload step.

## Mouse and touch

- **Drag** to orbit the specimen; **scroll or pinch** to zoom; **right-drag** or **Shift-drag** to pan.
- Click anatomical structures (lung lobes, airways, cartilage, diaphragm, heart, vessels, aorta, acinus, macrophage, thorax bones) to open a live inspection placard with regional values and descriptions.
- Below **700 px** viewport width the desktop rail and dock collapse into a bottom tab bar with three sheets: **Ventilate**, **Condition**, and **Views**. Placards and sheets adapt to narrow screens with no horizontal overflow.

## Keyboard shortcuts

| Key | Action |
| --- | --- |
| `1` | Camera preset: Overview |
| `2` | Camera preset: Macro bronchial tree |
| `3` | Camera preset: Bronchoscope flythrough |
| `4` | Camera preset: Alveolar acinus macro |
| `5` | Camera preset: Subphrenic (diaphragm) view |
| `g` or `G` | Toggle ghost (translucent) ribs vs. solid bone |
| `p` or `P` | Pause or resume the physiological simulation |
| `m` or `M` | Mute or unmute synthesized breath audio |
| `?` | Open or close the keyboard and controls help dialog |
| `Esc` | Close a placard, help dialog, or mobile sheet; exit flythrough |

## Camera and optical controls

- **Cameras:** Overview, Macro Bronchial, Flythrough (with progress scrubber and exit button), Acinus Macro, Subphrenic. Use the on-screen Exit button or `Esc` to leave flythrough; pressing `3` re-enters the flythrough preset.
- **Optics:** Theatre, Transillumination, and Fluorescence, available from the top quickbar or the Views section.
- **Ribcage:** Ghost ribs toggle (`g`), rib oscillation, and automatic pleural translucency per optical mode.

## Scenarios and interventions

| Scenario | Mechanistic change | Expected model response |
| --- | --- | --- |
| **Healthy Rest** | Baseline compliance `0.16 L/cmH2O`, tone `0.12`, surfactant `0.95` | FEV1/FVC ~0.75-0.88, SpO2 ~97-98%, EtCO2 ~37 mmHg |
| **Acute Bronchospasm** | Smooth-muscle tone `0.84` (Poiseuille `1/r^4` resistance surge), drive `1.35` | FEV1/FVC `< 0.70`, prolonged forced expiration, V/Q shunt and lower SpO2 |
| **Emphysema** | Compliance `0.24`, surfactant `0.58`, loss of radial tethering | Hyperinflation, elevated FRC, expiratory airway collapse, flow limitation |
| **Pulmonary Fibrosis** | Compliance `0.048` (stiff parenchyma), diffusing capacity reduction | Restrictive pattern: FVC `< 80%` of reference with preserved or high FEV1/FVC, hypoxemia |
| **High Altitude 4,500 m** | Barometric pressure drops to about `446 mmHg` in the simplified exponential atmosphere (`FiO2` 0.21) | Reduced inspired PO2, arterial hypoxemia with compensatory hyperventilation and lower PaCO2 |
| **Right Pneumothorax** (toggle) | Pleural leak decouples the right lung from the chest wall; the right lobe `Deflate` morph activates | Right lobe collapse, shunt increase and SpO2 drop; **chest drain** applies suction to re-expand the lung |
| **Bronchodilator** | 2.4 s aerosol burst (audible on an unmuted device), 12 s cooldown, 32 s relaxation window | Reverses smooth-muscle tone in bronchospasm and improves FEV1/FVC and peak flow |
| **FVC Maneuver** | Maximal inspiration to TLC then forced exhalation | Produces FEV1, FVC, FEV1/FVC, PEF, and the forced flow-volume envelope; auto-recovers to tidal breathing |

## Try this

1. Run a baseline **FVC maneuver**, then apply **Pulmonary Fibrosis** or **Acute Bronchospasm** and compare FEV1/FVC with the flow-volume loop.
2. During bronchospasm, press **Administer Bronchodilator** and watch mucosal constriction relax and obstruction resolve.
3. Induce a right **Pneumothorax**, then **Place Chest Drain** to evacuate pleural air and re-expand the right lobes.
4. Switch to **Transillumination** to silhouette the vessels, or **Fluorescence** for spectral autofluorescence; press `4` for capillary gas exchange in the acinus.

## Related docs

- [Physiological model](MODEL.md)
- [Architecture](ARCHITECTURE.md)
- [Quality assurance and verification](QA.md)
