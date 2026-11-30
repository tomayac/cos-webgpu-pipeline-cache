<!--
SPDX-FileCopyrightText: 2026 Thomas Steiner
SPDX-License-Identifier: Apache-2.0
-->

# WebGPU pipeline cache partitioning

Checks whether a compiled WebGPU pipeline is reused across sites. The page
compiles a large compute shader ([`shader.wgsl`](shader.wgsl), 320 KB) on its
own site and in an iframe from a second site, and times `createShaderModule()`
plus `createComputePipelineAsync()`.

**[Run it](https://tomayac.github.io/cos-webgpu-pipeline-cache/)** in a browser
with WebGPU. The second site is a mirror at
[cos-wpt-alt.github.io](https://cos-wpt-alt.github.io/cos-webgpu-pipeline-cache/).

## Results

Chrome 160 on macOS, one new shader:

| Context                                 | Compile time |
| --------------------------------------- | -----------: |
| Top level, first compile                |     4,530 ms |
| Top level, second compile               |        11 ms |
| Frame from another site, same shader    |     4,128 ms |
| Top level, after the cross-site compile |        20 ms |

The pipeline cache is keyed by the top-level site and the frame's site, so every
site compiles the same shader again. The page also stores the shader in
[Cross-Origin Storage](https://github.com/WICG/cross-origin-storage) when the
browser supports it, which saves the download but not the compile. Sharing the
compile is proposed in
[gpuweb/gpuweb#11110](https://github.com/gpuweb/gpuweb/issues/11110).

## Run it locally

```sh
node gen-shader.mjs # Regenerates shader.wgsl, optionally with a step count.
python3 -m http.server 8811
```

Open `http://localhost:8811/?other=http://127.0.0.1:8811`. The two hosts are two
sites.

## License

Apache 2.0. See [LICENSE](LICENSE).
