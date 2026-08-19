// Loaded from CDN so the site stays a plain set of static files -- no build
// step, no bundler, deployable to GitHub Pages as-is.
import ApkParser from 'https://esm.sh/app-info-parser@1.1.6';
import { unzipSync } from 'https://esm.sh/fflate@0.8.2';
import { extractDexStrings } from './dex-strings.js';

const EXODUS_API = 'https://reports.exodus-privacy.eu.org/api/trackers';
const SIGNATURES_FALLBACK_PATH = './trackers_signatures.json'; // see README

const dropzone = document.getElementById('dropzone');
const fileInput = document.getElementById('file-input');
const logEl = document.getElementById('log');
const reportEl = document.getElementById('report');
const errorEl = document.getElementById('error');

// ---------- drop zone wiring ----------

dropzone.addEventListener('click', () => fileInput.click());
dropzone.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileInput.click(); }
});
dropzone.addEventListener('dragover', (e) => { e.preventDefault(); dropzone.classList.add('dragover'); });
dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
dropzone.addEventListener('drop', (e) => {
  e.preventDefault();
  dropzone.classList.remove('dragover');
  const file = e.dataTransfer.files[0];
  if (file) handleFile(file);
});
fileInput.addEventListener('change', () => {
  if (fileInput.files[0]) handleFile(fileInput.files[0]);
});

// ---------- scan log (the progressive-reveal signature element) ----------

function resetLog() {
  logEl.innerHTML = '';
  logEl.hidden = false;
}
function logStage(label) {
  const line = document.createElement('div');
  line.className = 'scanlog-line';
  line.innerHTML = `<span>${label}</span><span class="status">done</span>`;
  logEl.appendChild(line);
}

// ---------- tracker signatures ----------

async function loadSignatures() {
  try {
    const res = await fetch(EXODUS_API);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    return Object.values(data.trackers)
      .filter((t) => (t.code_signature || '').length > 3)
      .map((t) => ({ name: t.name, pattern: new RegExp(t.code_signature), categories: t.categories || [] }));
  } catch (e) {
    // Live fetch can fail here for reasons unrelated to the tool itself --
    // most likely the Exodus API not sending CORS headers for arbitrary
    // browser origins (their docs discourage third-party production use of
    // the live API in general). If that's what's happening, the fix is a
    // one-time snapshot: fetch trackers_signatures.json yourself (the same
    // fetch_and_cache_signatures() step from the Colab/Python version works
    // fine there since it isn't subject to browser CORS), commit it into
    // this repo, and this function will fall back to it automatically.
    console.warn('Live Exodus fetch failed, trying local fallback:', e);
    try {
      const res = await fetch(SIGNATURES_FALLBACK_PATH);
      if (!res.ok) throw new Error('no local fallback present');
      const data = await res.json();
      return Object.values(data.trackers)
        .filter((t) => (t.code_signature || '').length > 3)
        .map((t) => ({ name: t.name, pattern: new RegExp(t.code_signature), categories: t.categories || [] }));
    } catch (e2) {
      console.warn('No tracker signatures available, continuing without tracker detection:', e2);
      return null; // caller shows "couldn't load tracker data" rather than a false "0 trackers"
    }
  }
}

function detectTrackers(strings, signatures) {
  const found = [];
  for (const sig of signatures) {
    if (strings.some((s) => sig.pattern.test(s))) {
      found.push({ name: sig.name, categories: sig.categories });
    }
  }
  return found;
}

// ---------- exported-component detection ----------
// app-info-parser already resolves the `exported` attribute (and Android's
// default-exported-if-it-has-an-intent-filter rule) per component, so we
// just filter on it -- same logic as the Python version, already done for us.

function countExported(list) {
  return (list || []).filter((c) => c.exported === true).length;
}

// ---------- main pipeline ----------

async function handleFile(file) {
  errorEl.hidden = true;
  reportEl.hidden = true;
  resetLog();

  try {
    const buf = new Uint8Array(await file.arrayBuffer());

    logStage('parsing manifest');
    const parser = new ApkParser(file); // app-info-parser accepts a File directly in the browser
    const manifest = await parser.parse();

    logStage('extracting dex strings');
    const dexFiles = unzipSync(buf, { filter: (f) => /^classes\d*\.dex$/.test(f.name) });
    let allStrings = [];
    for (const data of Object.values(dexFiles)) {
      allStrings.push(...extractDexStrings(data));
    }

    logStage('loading tracker signatures');
    const signatures = await loadSignatures();

    let trackers = [];
    if (signatures) {
      logStage('matching tracker signatures');
      trackers = detectTrackers(allStrings, signatures);
    }

    renderReport(manifest, trackers, signatures !== null);
  } catch (e) {
    console.error(e);
    errorEl.hidden = false;
    errorEl.textContent = `Couldn't analyze this file: ${e.message}`;
  }
}

// ---------- rendering ----------

function renderReport(manifest, trackers, trackersAvailable) {
  const app = manifest.application || {};
  const label = Array.isArray(app.label) ? app.label[0] : (app.label || manifest.package);
  const perms = (manifest.usesPermissions || []).map((p) => p.name.split('.').pop());

  const exportedActivities = countExported(app.activities);
  const exportedServices = countExported(app.services);
  const exportedReceivers = countExported(app.receivers);
  const exportedProviders = countExported(app.providers);
  const totalExported = exportedActivities + exportedServices + exportedReceivers + exportedProviders;

  reportEl.innerHTML = `
    <div class="report-header">
      <div class="report-app-name">${escapeHtml(label)}</div>
      <div class="report-package">${escapeHtml(manifest.package)}</div>
      <div class="report-meta">
        <span>v${escapeHtml(manifest.versionName)} (${manifest.versionCode})</span>
        <span>min SDK ${manifest.usesSdk?.minSdkVersion ?? '?'} / target ${manifest.usesSdk?.targetSdkVersion ?? '?'}</span>
      </div>
    </div>

    <div class="panel">
      <div class="panel-title">Permissions <span class="count">(${perms.length})</span></div>
      ${perms.length
        ? `<div class="pill-list">${perms.map((p) => `<span class="pill">${escapeHtml(p)}</span>`).join('')}</div>`
        : `<div class="empty-note">No permissions requested.</div>`}
    </div>

    <div class="panel ${totalExported > 0 ? 'signal-flag' : 'signal-clear'}">
      <div class="panel-title">Exported components <span class="count">(${totalExported})</span></div>
      <div class="empty-note">
        Reachable from outside the app: ${exportedActivities} activities,
        ${exportedServices} services, ${exportedReceivers} receivers,
        ${exportedProviders} providers.
      </div>
    </div>

    <div class="panel ${trackers.length > 0 ? 'signal-flag' : 'signal-clear'}">
      <div class="panel-title">Trackers <span class="count">(${trackers.length})</span></div>
      ${!trackersAvailable
        ? `<div class="empty-note">Tracker signature data couldn't be loaded, so this check was skipped -- see the console for details.</div>`
        : trackers.length
          ? trackers.map((t) => `
              <div class="tracker-item">
                <span class="tracker-name">${escapeHtml(t.name)}</span>
                <span class="tracker-cat">${escapeHtml(t.categories.join(', ') || 'uncategorized')}</span>
              </div>`).join('')
          : `<div class="empty-note">No known trackers detected.</div>`}
    </div>
  `;
  reportEl.hidden = false;
}

function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str ?? '';
  return div.innerHTML;
}
