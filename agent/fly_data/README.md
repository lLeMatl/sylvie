# Fruit-fly connectome data (attribution and license)

This directory holds `connectome.bin.gz`, the data used by `agent/fly_brain.py`.

## What the file is

- Binary, gzip-compressed FlyWire whole-brain connectome: 139,255 neurons and
  2,698,236 synaptic connections (header N=139,255, E=2,698,236).
- Layout: header, per-neuron region and group metadata, then a
  `(uint32 pre, uint32 post, float32 weight)` record per edge.
- Copied byte-for-byte from `snedea/flybrain`, path `data/connectome.bin.gz`.
  - Upstream commit: `9191824d17871b7851645782d53d23f213ddb938` (main, at the time of the copy).
  - Git blob SHA: `5559a1ea2fdf7e65e476abd87ff542e4d0b00bf8` (matches upstream).
  - SHA-256: `fbf8d440ca1207c7573e1acdd2366f9d0beb9b533c1710f21681264f81b1cc49`.
  - Size: 12,443,952 bytes. Decompressed: 32,796,605 bytes.

## Sources and licenses

| Item | Source | License | Obligation |
|---|---|---|---|
| Connectome data (this file) | FlyWire FAFB v783 connectome, as packaged by `snedea/flybrain` | **CC BY-NC 4.0** (FlyWire public release terms; the project treats derived files under the same terms) | Attribution. **Non-commercial use only.** |
| Binary packaging and loader (`snedea/flybrain` `js/connectome.js`, `js/sim-worker.js`) | `snedea/flybrain` | MIT, Copyright (c) 2017 Seth Miller | Keep the copyright and permission notice. |
| `agent/fly_brain.py` | Sylvie | Repository license | Independent Python port. It follows the upstream LIF scheme (leak 0.95, threshold 1.0, refractory 3, weight normalisation by max |w| times 0.15). It is not a line-by-line copy. |

Upstream code license: `snedea/flybrain/license.md` (MIT, Copyright (c) [2017] [Seth Miller]).
The upstream README does not state a data license. The FlyWire data terms apply.

Note on the license: the owner has confirmed that this project is non-commercial, which
is the condition for using the data under CC BY-NC 4.0. **Do not use this data in a
commercial product without a separate license from FlyWire.**

## Citations (required by FlyWire)

- Dorkenwald S, et al. Neuronal wiring diagram of an adult brain. *Nature* 634, 124–138 (2024). doi:10.1038/s41586-024-07558-y
- Schlegel P, et al. Whole-brain annotation and multi-connectome cell typing of Drosophila. *Nature* 634, 139–152 (2024). doi:10.1038/s41586-024-07686-5
- Upstream software: Miller S. `snedea/flybrain` (MIT). https://github.com/snedea/flybrain

## How the agent uses it

- `fly_brain.py` loads this file lazily, once per process, on the first `fly` job.
- The path is `FLY_CONNECTOME_PATH` if set. If it is unset, the default is this file.
- Setting `FLY_CONNECTOME_PATH` to an empty string disables the job.
- Measured on the real file: parse about 1 s, peak RSS about 72–95 MiB.
