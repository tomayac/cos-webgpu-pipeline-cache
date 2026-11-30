// SPDX-FileCopyrightText: 2026 Thomas Steiner
// SPDX-License-Identifier: Apache-2.0

const params = new URLSearchParams(location.search);
// The two sites that serve this page. Each is the other's cross-site
// counterpart, unless `?other=` names a different origin.
const SITES = ['https://tomayac.github.io', 'https://cos-wpt-alt.github.io'];
const other =
  params.get('other') ??
  SITES.find((site) => site !== location.origin) ??
  SITES[0];

let salt = Number(params.get('salt') ?? 0);

const toHex = (buffer) =>
  Array.from(new Uint8Array(buffer), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('');

// Returns the WGSL source with `salt` applied, so that every salt is a new
// shader and a new cache key. Reads it from Cross-Origin Storage when COS
// discloses it, and otherwise fetches it and stores it in COS.
async function loadSource() {
  const text = (await (await fetch('shader.wgsl')).text()).replace(
    'const SALT = 0u;',
    `const SALT = ${salt}u;`,
  );
  if (!('crossOriginStorage' in navigator)) {
    return { text, from: 'network (no COS)' };
  }
  const bytes = new TextEncoder().encode(text);
  const hash = {
    algorithm: 'SHA-256',
    value: toHex(await crypto.subtle.digest('SHA-256', bytes)),
  };
  try {
    const handle = await navigator.crossOriginStorage.getFileHandle(hash);
    return { text: await (await handle.getFile()).text(), from: 'COS' };
  } catch (error) {
    if (error.name !== 'NotFoundError') throw error;
    const handle = await navigator.crossOriginStorage.getFileHandle(hash, {
      create: true,
      origins: '*',
    });
    const writable = await handle.createWritable();
    await writable.write(bytes);
    await writable.close();
    return { text, from: 'network, stored in COS' };
  }
}

// Compiles the shader into a compute pipeline, runs it once to check that it
// works, and returns how long `createShaderModule()` plus
// `createComputePipelineAsync()` took.
async function compile() {
  const { text, from } = await loadSource();
  const adapter = await navigator.gpu?.requestAdapter();
  if (!adapter) throw new Error('WebGPU is not available.');
  const device = await adapter.requestDevice();

  const start = performance.now();
  const module = device.createShaderModule({ code: text });
  const pipeline = await device.createComputePipelineAsync({
    layout: 'auto',
    compute: { module, entryPoint: 'main' },
  });
  const ms = performance.now() - start;

  const data = device.createBuffer({
    size: 1024 * 16,
    usage: GPUBufferUsage.STORAGE,
  });
  const encoder = device.createCommandEncoder();
  const pass = encoder.beginComputePass();
  pass.setPipeline(pipeline);
  pass.setBindGroup(
    0,
    device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [{ binding: 0, resource: { buffer: data } }],
    }),
  );
  pass.dispatchWorkgroups(16);
  pass.end();
  device.queue.submit([encoder.finish()]);
  await device.queue.onSubmittedWorkDone();
  device.destroy();
  return { origin: location.origin, salt, from, ms };
}

// In a frame, compile at once and report to the embedder.
if (params.has('frame')) {
  compile().then(
    (result) => parent.postMessage({ type: 'pipeline-cache', ...result }, '*'),
    (error) =>
      parent.postMessage({ type: 'pipeline-cache', error: error.message }, '*'),
  );
} else {
  const rows = document.querySelector('#rows');
  const status = document.querySelector('#status');
  const buttons = document.querySelectorAll('button');
  document.querySelector('#other').textContent = new URL(other).host;

  const addRow = (context, { from, ms, error }) => {
    const tr = document.createElement('tr');
    const cells = [
      context,
      salt,
      error ?? from,
      error ? '' : `${ms.toFixed(1)} ms`,
    ];
    for (const text of cells) {
      const td = document.createElement('td');
      td.textContent = text;
      tr.append(td);
    }
    rows.append(tr);
  };

  const busy = async (label, task) => {
    buttons.forEach((button) => (button.disabled = true));
    status.textContent = `${label}…`;
    try {
      await task();
      status.textContent = '';
    } catch (error) {
      status.textContent = error.message;
    } finally {
      buttons.forEach((button) => (button.disabled = false));
    }
  };

  // Loads this page from the other site in an iframe and waits for its result.
  const compileInFrame = () =>
    new Promise((resolve) => {
      const iframe = document.createElement('iframe');
      iframe.allow = 'cross-origin-storage';
      iframe.hidden = true;
      const onMessage = (event) => {
        // The frame may post other messages, such as the COS extension's own.
        if (
          event.source !== iframe.contentWindow ||
          event.data?.type !== 'pipeline-cache'
        ) {
          return;
        }
        removeEventListener('message', onMessage);
        iframe.remove();
        resolve(event.data);
      };
      addEventListener('message', onMessage);
      iframe.src = `${other}${location.pathname}?frame&salt=${salt}`;
      document.body.append(iframe);
    });

  document.querySelector('#new').addEventListener('click', () => {
    salt = Math.floor(Math.random() * 1e9);
    const url = new URL(location.href);
    url.searchParams.set('salt', salt);
    history.replaceState(null, '', url);
    status.textContent = `New shader, salt ${salt}.`;
  });

  document
    .querySelector('#here')
    .addEventListener('click', () =>
      busy('Compiling on this site', async () =>
        addRow(`Top level on ${location.host}`, await compile()),
      ),
    );

  document
    .querySelector('#frame')
    .addEventListener('click', () =>
      busy('Compiling in a cross-site frame', async () =>
        addRow(
          `Frame from ${new URL(other).host} on ${location.host}`,
          await compileInFrame(),
        ),
      ),
    );
}
